import { Command } from 'commander';
import fs from 'fs';
import path from 'path';
import express from 'express';
import bodyParser from 'body-parser';
import multer from 'multer';
import swaggerUi from 'swagger-ui-express';
import swaggerJsdoc from 'swagger-jsdoc';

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

if (!options.cache.endsWith('/')) {
    options.cache += '/';
}

if (!fs.existsSync(options.cache)) {
    fs.mkdirSync(options.cache, { recursive: true});
}

const inventory = [];
let nextInventoryId = 1;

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

app.listen(options.port, options.host, () => {
    console.log(`Server started http://${options.host}:${options.port}`);
});

app.get('/RegisterForm.html', (req, res) => {
    res.sendFile(path.join(process.cwd(), 'RegisterForm.html'));
});

app.get('/SearchForm.html', (req, res) => {
    res.sendFile(path.join(process.cwd(), 'SearchForm.html'));
});

app.post('/register', upload.single('photo'), (req, res) => {
    /**
     * #swagger.tags = ['Inventory']
     * #swagger.description = 'Реєстрація нового пристрою через веб форму.'
     * #swagger.parameters['inventory_name'] = { description: 'Ім’я речі (обов’язково має бути присутнє).', type: 'string', required: true }
     * #swagger.parameters['description'] = { description: 'Опис речі.', type: 'string' }
     * #swagger.parameters['photo'] = { description: 'Файл фото зображення.', type: 'file' }
     */

    const { inventory_name, description } = req.body;
    
    // Перевірка обов'язкового поля inventory_name [cite: 48]
    if (!inventory_name) {
        // Якщо ім'я не задано, сервер повертає статус код 400 (Bad Request) [cite: 48]
        return res.status(400).send('Inventory name is required');
    }

    const newId = nextInventoryId++;
    let photoPath = '';

    if (req.file) {
        // Multer тимчасово збереже файл з оригінальним іменем. 
        // Перейменовуємо файл на <ID>.jpeg
        const newFileName = `${newId}.jpeg`;
        const oldPath = req.file.path;
        photoPath = path.join(options.cache, newFileName);
        
        try {
            fs.renameSync(oldPath, photoPath);
        } catch (error) {
            console.error('Error renaming file:', error);
            // Якщо перейменування не вдалося, видаляємо створений файл.
            fs.unlinkSync(oldPath);
            return res.status(500).send('Error saving photo');
        }
    }

    const newInventoryItem = {
        ID: newId,
        InventoryName: inventory_name,
        Description: description || '',
        PhotoLink: photoPath ? `/inventory/${newId}/photo` : null
    };

    inventory.push(newInventoryItem);
    console.log(`Registered new item with ID: ${newId}`);

    // Успішний POST має повертати код 201 (Created) [cite: 80]
    res.status(201).json({ 
        message: 'Created', 
        item: newInventoryItem 
    });
});

app.get('/inventory', (req, res) => {
    /**
     * #swagger.tags = ['Inventory']
     * #swagger.description = 'Отримання списку всіх інвентаризованих речей.'
     */
    // Повертає JSON зі списком [cite: 48]
    // Кожен об'єкт містить ID, інформацію та посилання на зображення [cite: 48]
    res.status(200).json(inventory);
});

app.get('/inventory/:id', (req, res) => {
    /**
     * #swagger.tags = ['Inventory']
     * #swagger.description = 'Отримання інформації про конкретну річ за унікальним ID.'
     * #swagger.parameters['id'] = { description: 'Унікальний ідентифікатор інвентаризованої речі.', type: 'integer', required: true }
     */
    const id = parseInt(req.params.id);
    const item = inventory.find(i => i.ID === id);

    if (item) {
        // Повертає інформацію про річ у вигляді JSON [cite: 48]
        res.status(200).json(item); 
    } else {
        // Повертає статус код 404 (Not found), якщо річ з таким ID не існує [cite: 48]
        res.status(404).send('Not found');
    }
});

app.put('/inventory/:id', (req, res) => {
    /**
     * #swagger.tags = ['Inventory']
     * #swagger.description = 'Оновлення імені або опису конкретної речі.'
     * #swagger.parameters['id'] = { description: 'Унікальний ідентифікатор інвентаризованої речі.', type: 'integer', required: true }
     * #swagger.parameters['body'] = { in: 'body', description: 'Дані (JSON), що містять нове ім’я чи опис речі.', required: true, schema: { inventory_name: 'New Name', description: 'Updated Description' } }
     */
    const id = parseInt(req.params.id);
    const item = inventory.find(i => i.ID === id);

    if (!item) {
        // Повертає статус код 404 (Not found), якщо річ з таким ID не існує [cite: 48]
        return res.status(404).send('Not found');
    }

    const { inventory_name, description } = req.body;

    // Оновлює ім'я та/або опис існуючої речі [cite: 48]
    if (inventory_name !== undefined) {
        item.InventoryName = inventory_name;
    }
    if (description !== undefined) {
        item.Description = description;
    }

    res.status(200).json({ message: 'Updated', item });
});

app.get('/inventory/:id/photo', (req, res) => {
    /**
     * #swagger.tags = ['Inventory']
     * #swagger.description = 'Отримання фото зображення конкретної речі.'
     * #swagger.parameters['id'] = { description: 'Унікальний ідентифікатор інвентаризованої речі.', type: 'integer', required: true }
     */
    const id = parseInt(req.params.id);
    const filePath = path.join(process.cwd(), options.cache, `${id}.jpeg`);
    console.log(filePath);

    // Перевірка, чи існує файл фото
    if (fs.existsSync(filePath)) {
        // Відповідь яка містить картинку, має мати хедер Content-Type зі значенням image/jpeg [cite: 82]
        res.sendFile(filePath, (err) => {
            if (err) {
                // Повертає статус код 404 (Not found), якщо річ або фото не існує [cite: 50]
                res.status(404).send('Photo file not found');
            }
        });
    } else {
        // Повертає статус код 404 (Not found), якщо річ або фото не існує [cite: 50]
        res.status(404).send('Photo not found');
    }
});

app.put('/inventory/:id/photo', upload.single('photo'), async (req, res) => {
    /**
     * #swagger.tags = ['Inventory']
     * #swagger.description = 'Оновлення фото зображення конкретної речі.'
     * #swagger.parameters['id'] = { description: 'Унікальний ідентифікатор інвентаризованої речі.', type: 'integer', required: true }
     * #swagger.parameters['photo'] = { description: 'Новий файл фото зображення.', type: 'file', required: true }
     */
    const id = parseInt(req.params.id);
    const item = inventory.find(i => i.ID === id);

    if (!item) {
        // Повертає статус код 404 (Not found), якщо річ не існує [cite: 55]
        return res.status(404).send('Not found');
    }

    if (!req.file) {
        return res.status(400).send('Photo file is required');
    }
    
    // Перейменовуємо файл на <ID>.jpeg
    const newFileName = `${id}.jpeg`;
    const oldPath = req.file.path;
    const newPath = path.join(options.cache, newFileName);

    try {
        // Переміщення/перейменування файлу
        fs.renameSync(oldPath, newPath);
        item.PhotoLink = `/inventory/${id}/photo`;
        console.log(`Updated photo for item ID: ${id}`);
        res.status(200).send('Photo updated');
    } catch (error) {
        console.error('Error updating photo:', error);
        // Якщо перейменування не вдалося, видаляємо створений файл.
        fs.unlinkSync(oldPath);
        res.status(500).send('Internal Server Error during file operation');
    }
});

app.delete('/inventory/:id', (req, res) => {
    /**
     * #swagger.tags = ['Inventory']
     * #swagger.description = 'Видалення інвентаризованої речі зі списку.'
     * #swagger.parameters['id'] = { description: 'Унікальний ідентифікатор інвентаризованої речі.', type: 'integer', required: true }
     */
    const id = parseInt(req.params.id);
    const itemIndex = inventory.findIndex(i => i.ID === id);

    if (itemIndex > -1) {
        // Видаляємо фото з кешу
        const photoPath = path.join(options.cache, `${id}.jpeg`);
        if (fs.existsSync(photoPath)) {
            fs.unlinkSync(photoPath);
            console.log(`Deleted photo file for ID: ${id}`);
        }

        // Видаляємо об'єкт з інвентаризації
        inventory.splice(itemIndex, 1);
        console.log(`Deleted item ID: ${id}`);
        // Повертає код 200 (ОК) [cite: 80]
        res.status(200).send('Deleted');
    } else {
        // Повертає статус код 404 (Not found), якщо річ з таким ID не існує [cite: 59]
        res.status(404).send('Not Found');
    }
});

app.post('/search', (req, res) => {
    /**
     * #swagger.tags = ['Inventory']
     * #swagger.description = 'Обробка запиту пошуку пристрою за ID.'
     * #swagger.parameters['id'] = { description: 'Серійний номер/ID для пошуку.', type: 'string', required: true }
     * #swagger.parameters['has_photo'] = { description: 'Прапорець: додати посилання на фото до опису.', type: 'boolean' }
     */
    // Реалізує запит з використанням x-www-form-urlencoded [cite: 74, 75]
    const searchId = parseInt(req.body.id);
    const hasPhoto = req.body.has_photo === 'on' || req.body.has_photo === 'true'; // Обробка прапорця

    const item = inventory.find(i => i.ID === searchId);

    if (item) {
        let result = { ...item };
        
        // Перевірка прапорця, який дає змогу додати посилання на фото [cite: 77]
        if (!hasPhoto) {
            delete result.PhotoLink; // Видаляємо посилання, якщо прапорець не встановлено
        }
        // Повертає інформацію про знайдену річ [cite: 78]
        res.status(200).json(result);
    } else {
        // Повертає 404 (Not Found) [cite: 78]
        res.status(404).send('Not Found');
    }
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
                url: `http://${options.host}:${options.port}`,
                description: 'Local Server'
            }
        ],
    },
    // Сканує файли для JSDoc-коментарів (як ті, що ми додали вище)
    apis: ['./main.js'], // Переконайтеся, що це правильна назва файлу
};

const swaggerSpec = swaggerJsdoc(swaggerOptions);
app.use('/docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));