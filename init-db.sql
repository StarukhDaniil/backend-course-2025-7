-- init-db.sql

-- Створення таблиці для інвентарних елементів
CREATE TABLE IF NOT EXISTS inventory_items (
    id SERIAL PRIMARY KEY,
    inventory_name VARCHAR(255) NOT NULL,
    description TEXT,
    photo_link VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Додавання тестових даних (якщо потрібно)
INSERT INTO inventory_items (inventory_name, description, photo_link) VALUES 
('Laptop Dell Latitude', 'Used laptop for development team.', 'http://example.com/photo1.jpg'),
('Monitor HP 27', '27-inch monitor, excellent condition.', NULL);