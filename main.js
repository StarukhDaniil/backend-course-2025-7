import 'dotenv/config';
import { Command } from 'commander';
import fs from 'fs';
import path from 'path';
import express from 'express';
import bodyParser from 'body-parser';
import multer from 'multer';
import swaggerUi from 'swagger-ui-express';
import swaggerJsdoc from 'swagger-jsdoc';
import pkg from 'pg'; 
const { Pool } = pkg;

const program = new Command();


program
    .requiredOption('-h, --host <link>', 'link to host')
    .requiredOption('-p, --port <number>', 'server port')
    .requiredOption('-c, --cache <path>', 'path to cache directory')
    .configureOutput({
        writeErr: (str) => {
            if (str.toLowerCase().includes('required option \'-h, --host <link>\' not specified')) {
                console.error('Please, specify host');
            }
            else if (str.toLowerCase().includes('option \'-h, --host <link>\' argument missing')) {
                console.error('Cannot find host');
            }
            else if (str.toLowerCase().includes('required option \'-p, --port <port>\' not specified')) {
                console.error('Please, specify port');
            }
            else if (str.toLowerCase().includes('option \'-p, --input <port>\' argument missing')) {
                console.error('Cannot find port');
            }
            else if (str.toLowerCase().includes('option \'-c, --cache <path>\' argument missing')) {
                console.error('Cannot find input file');
            }
            else {
                console.error(str);
            }
            process.exit(1);
        }
    });

program.parse(process.argv);

const options = program.opts();

const currentPort = process.env.PORT || options.port || 3000;
const currentHost = process.env.HOST || options.host || '0.0.0.0';

if (!options.cache.endsWith('/')) {
    options.cache += '/';
}

if (!fs.existsSync(options.cache)) {
    fs.mkdirSync(options.cache, { recursive: true});
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, options.cache);
    },
    filename: (req, file, cb) => {
        // Multer буде використаний лише для /register, де ми присвоюємо ID
        // Для /inventory/:id/photo - обробка буде в PUT
        cb(null, file.originalname); // Тимчасово, для Multer нам потрібен ID, який ми ще не знаємо
    }
});

const upload = multer({ storage: storage });

const app = express();

app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

const dbConfig = {
    user: process.env.DB_USER,
    host: process.env.DB_HOST,
    database: process.env.DB_NAME,
    password: process.env.DB_PASSWORD,
    port: process.env.DB_PORT,
    max: 20,
    idleTimeoutMillis: 30000,
};

const pool = new Pool(dbConfig);

pool.on('error', (err, client) => {
    console.error('Unexpected error in client DB: ', err);
    process.exit(-1);
})

async function connectToDB() {
    try {
        const client = await pool.connect();
        console.log('Connection with PostgreSQL DB established successfully');
        client.release();
    }
    catch (err) {
        console.error("Error connecting to DB: ", err.message);
    }
}

app.listen(currentPort, currentHost, () => {
    console.log(`Server started http://${currentHost}:${currentPort}`);
    connectToDB();
});


app.get('/RegisterForm.html', (req, res) => {
    res.sendFile(path.join(process.cwd(), 'RegisterForm.html'));
});

app.get('/SearchForm.html', (req, res) => {
    res.sendFile(path.join(process.cwd(), 'SearchForm.html'));
});


// 2. POST /register
app.post('/register', upload.single('photo'), async (req, res) => {
    /**
     * @swagger
     * /register:
     *   post:
     *     tags:
     *       - Inventory
     *     summary: Реєстрація нового пристрою через вебформу
     *     requestBody:
     *       required: true
     *       content:
     *         multipart/form-data:
     *           schema:
     *             type: object
     *             properties:
     *               inventory_name:
     *                 type: string
     *                 description: Ім’я речі (обов’язково)
     *               description:
     *                 type: string
     *                 description: Опис речі
     *               photo:
     *                 type: string
     *                 format: binary
     *                 description: Файл фото
     *             required:
     *               - inventory_name
     *     responses:
     *       201:
     *         description: Нова річ успішно зареєстрована
     *       400:
     *         description: Помилка у введених даних
     *       500:
     *         description: Внутрішня помилка сервера
     */

    const { inventory_name, description } = req.body;

    if (!inventory_name) {
        return res.status(400).send('Inventory name is required');
    }

    let photoLink = null;
    let newId;

    try {
        const insertResult = await pool.query(
            `INSERT INTO inventory_items (inventory_name, description)
             VALUES ($1, $2)
             RETURNING id`,
            [inventory_name, description || '']
        );

        newId = insertResult.rows[0].id;

        if (req.file) {
            const newPath = path.join(options.cache, `${newId}.jpeg`);
            fs.renameSync(req.file.path, newPath);
            photoLink = `/inventory/${newId}/photo`;

            await pool.query(
                'UPDATE inventory_items SET photo_link = $1 WHERE id = $2',
                [photoLink, newId]
            );
        }

        res.status(201).json({
            message: 'Created',
            item: {
                id: newId,
                inventory_name,
                description: description || '',
                photo_url: photoLink
            }
        });
    } catch (err) {
        res.status(500).send('Internal Server Error');
    }
});


// 3. GET /inventory
app.get('/inventory', async (req, res) => {
    /**
     * @swagger
     * /inventory:
     *   get:
     *     tags:
     *       - Inventory
     *     summary: Отримання списку всіх речей
     *     responses:
     *       200:
     *         description: Список отримано
     *       500:
     *         description: Помилка сервера
     */
    try {
        const result = await pool.query(
            'SELECT id, inventory_name, description, photo_link AS photo_url FROM inventory_items ORDER BY id'
        );
        res.status(200).json(result.rows);
    } catch {
        res.status(500).send('Internal Server Error');
    }
});


// 4. GET /inventory/{id}
app.get('/inventory/:id', async (req, res) => {
    /**
     * @swagger
     * /inventory/{id}:
     *   get:
     *     tags:
     *       - Inventory
     *     summary: Отримання речі за ID
     *     parameters:
     *       - in: path
     *         name: id
     *         required: true
     *         schema:
     *           type: integer
     *     responses:
     *       200:
     *         description: Успішно
     *       404:
     *         description: Річ не знайдена
     */

    const id = parseInt(req.params.id);

    const result = await pool.query(
        'SELECT id, inventory_name, description, photo_link AS photo_url FROM inventory_items WHERE id = $1',
        [id]
    );

    if (!result.rows.length) {
        return res.status(404).send('Not found');
    }

    res.status(200).json(result.rows[0]);
});

// 5. PUT /inventory/{id} (Оновлення даних)
app.put('/inventory/:id', async (req, res) => {
    /**
     * @swagger
     * /inventory/{id}:
     *   put:
     *     tags:
     *       - Inventory
     *     summary: Оновлення імені або опису конкретної речі
     *     parameters:
     *       - in: path
     *         name: id
     *         required: true
     *         schema:
     *           type: integer
     *         description: Унікальний ідентифікатор інвентаризованої речі
     *     requestBody:
     *       required: true
     *       content:
     *         application/json:
     *           schema:
     *             type: object
     *             properties:
     *               inventory_name:
     *                 type: string
     *                 description: Нове ім’я речі
     *               description:
     *                 type: string
     *                 description: Оновлений опис речі
     *     responses:
     *       200:
     *         description: Річ успішно оновлена
     *       404:
     *         description: Річ не знайдена
     *       500:
     *         description: Внутрішня помилка сервера
     */

    const id = parseInt(req.params.id);
    const { inventory_name, description } = req.body;

    let queryParts = [];
    let values = [];
    let paramIndex = 1;

    if (inventory_name !== undefined) {
        queryParts.push(`inventory_name = $${paramIndex++}`);
        values.push(inventory_name);
    }
    if (description !== undefined) {
        queryParts.push(`description = $${paramIndex++}`);
        values.push(description);
    }

    if (queryParts.length === 0) {
        return res.status(400).send('No fields to update');
    }
    
    values.push(id); 

    const updateQuery = `
        UPDATE inventory_items
        SET ${queryParts.join(', ')}
        WHERE id = $${paramIndex}
        RETURNING id, inventory_name, description, photo_link AS photo_url;
    `;

    try {
        const result = await pool.query(updateQuery, values);
        
        if (result.rows.length > 0) {
            res.status(200).json({ message: 'Updated', item: result.rows[0] });
        } else {
            res.status(404).send('Not found');
        }
    } catch (err) {
        console.error(`Database error updating item ID ${id}:`, err.message);
        res.status(500).send('Internal Server Error');
    }
});

// 6. GET /inventory/{id}/photo
app.get('/inventory/:id/photo', (req, res) => {
    /**
     * @swagger
     * /inventory/{id}/photo:
     *   get:
     *     tags:
     *       - Inventory
     *     summary: Отримання фото речі
     *     parameters:
     *       - in: path
     *         name: id
     *         required: true
     *         schema:
     *           type: integer
     *     responses:
     *       200:
     *         description: Фото отримано
     *       404:
     *         description: Фото не знайдено
     */

    const filePath = path.join(process.cwd(), options.cache, `${req.params.id}.jpeg`);

    if (!fs.existsSync(filePath)) {
        return res.status(404).send('Photo not found');
    }

    res.sendFile(filePath);
});

// 7. PUT /inventory/{id}/photo (Оновлення фото)
app.put('/inventory/:id/photo', upload.single('photo'), async (req, res) => {
    /**
     * @swagger
     * /inventory/{id}/photo:
     *   put:
     *     tags:
     *       - Inventory
     *     summary: Оновлення фото зображення конкретної речі
     *     parameters:
     *       - in: path
     *         name: id
     *         required: true
     *         schema:
     *           type: integer
     *         description: Унікальний ідентифікатор інвентаризованої речі
     *     requestBody:
     *       required: true
     *       content:
     *         multipart/form-data:
     *           schema:
     *             type: object
     *             properties:
     *               photo:
     *                 type: string
     *                 format: binary
     *                 description: Новий файл фото зображення
     *     responses:
     *       200:
     *         description: Фото успішно оновлено
     *       400:
     *         description: Файл фото не надано
     *       404:
     *         description: Річ не знайдена
     *       500:
     *         description: Помилка сервера при обробці файлу
     */

    const id = parseInt(req.params.id);

    if (!req.file) {
        return res.status(400).send('Photo file is required');
    }

    try {
        // 1. Перевіряємо, чи існує запис у БД
        const checkResult = await pool.query('SELECT id FROM inventory_items WHERE id = $1', [id]);
        if (checkResult.rows.length === 0) {
            fs.unlinkSync(req.file.path);
            return res.status(404).send('Not found');
        }

        // 2. Перейменовуємо файл та оновлюємо БД
        const newPath = path.join(options.cache, `${id}.jpeg`);
        const photoLink = `/inventory/${id}/photo`;

        fs.renameSync(req.file.path, newPath);

        await pool.query(
            'UPDATE inventory_items SET photo_link = $1 WHERE id = $2',
            [photoLink, id]
        );

        res.status(200).send('Photo updated');

    } catch (error) {
        console.error('Error updating photo:', error);
        if (req.file && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
        }
        res.status(500).send('Internal Server Error during file operation');
    }
});

// 8. DELETE /inventory/{id} (Видалення)
app.delete('/inventory/:id', async (req, res) => {
    /**
     * @swagger
     * /inventory/{id}:
     *   delete:
     *     tags:
     *       - Inventory
     *     summary: Видалення інвентаризованої речі зі списку
     *     parameters:
     *       - in: path
     *         name: id
     *         required: true
     *         schema:
     *           type: integer
     *     responses:
     *       200:
     *         description: Річ успішно видалена
     *       404:
     *         description: Річ не знайдена
     *       500:
     *         description: Внутрішня помилка сервера
     */

    const id = parseInt(req.params.id);

    try {
        // 1. Видаляємо запис з БД
        const deleteResult = await pool.query('DELETE FROM inventory_items WHERE id = $1 RETURNING photo_link', [id]);

        if (deleteResult.rows.length > 0) {
            // 2. Видаляємо фізичний файл фото, якщо він існував
            const photoLink = deleteResult.rows[0].photo_link;
            if (photoLink) {
                const photoPath = path.join(options.cache, `${id}.jpeg`);
                if (fs.existsSync(photoPath)) {
                    fs.unlinkSync(photoPath);
                }
            }
            res.status(200).send('Deleted');
        } else {
            res.status(404).send('Not Found');
        }
    } catch (err) {
        console.error('Error deleting item:', err.message);
        res.status(500).send('Internal Server Error');
    }
});

// 9. POST /search
app.post('/search', async (req, res) => {
    /**
     * @swagger
     * /search:
     *   post:
     *     tags:
     *       - Inventory
     *     summary: Пошук речі за ID
     *     requestBody:
     *       required: true
     *       content:
     *         application/x-www-form-urlencoded:
     *           schema:
     *             type: object
     *             properties:
     *               id:
     *                 type: integer
     *               has_photo:
     *                 type: boolean
     *     responses:
     *       200:
     *         description: Річ знайдено
     *       404:
     *         description: Річ не знайдена
     */

    const id = parseInt(req.body.id);

    const result = await pool.query(
        'SELECT id, inventory_name, description, photo_link AS photo_url FROM inventory_items WHERE id = $1',
        [id]
    );

    if (!result.rows.length) {
        return res.status(404).send('Not Found');
    }

    res.status(200).json(result.rows[0]);
});


const swaggerOptions = {
    definition: {
        openapi: '3.0.0',
        info: {
            title: 'Inventory Service API',
            version: '1.0.0',
            description: 'API для системи інвентаризації (Лабораторна робота №6)'
        },
        servers: [
            {
                url: `http://127.0.0.1:${currentPort}`,
                description: 'Local Server'
            }
        ],
    },
    // Сканує файли для JSDoc-коментарів (як ті, що ми додали вище)
    apis: ['./main.js'], // Переконайтеся, що це правильна назва файлу
};

const swaggerSpec = swaggerJsdoc(swaggerOptions);
app.use('/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));