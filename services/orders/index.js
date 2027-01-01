const express = require('express');
const { Pool } = require('pg');
const { createClient } = require('redis');

const PORT = process.env.PORT || 3000;
const EVENTS_KEY = process.env.EVENTS_KEY || 'events:orders';

const pool = new Pool({
  host: process.env.PGHOST || 'localhost',
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || 'postgres',
  database: process.env.PGDATABASE || 'orders',
});

const redis = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
redis.on('error', (err) => console.error('redis error:', err.message));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function retry(label, fn) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      console.log(`${label} not ready (attempt ${attempt}): ${err.message}`);
      await sleep(2000);
    }
  }
}

const app = express();
app.use(express.json());

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// Create an order, store it in PostgreSQL and publish an "order.created" event.
app.post('/orders', async (req, res) => {
  const { customerId, items, address } = req.body || {};
  if (!customerId || !Array.isArray(items) || items.length === 0 || !address) {
    return res.status(400).json({ error: 'customerId, items (non-empty array) and address are required' });
  }
  try {
    const { rows } = await pool.query(
      'INSERT INTO orders (customer_id, items, address) VALUES ($1, $2, $3) RETURNING id, customer_id, items, address, created_at',
      [customerId, JSON.stringify(items), address]
    );
    const order = rows[0];
    const event = {
      type: 'order.created',
      data: { orderId: order.id, address: order.address, createdAt: order.created_at },
    };
    await redis.lPush(EVENTS_KEY, JSON.stringify(event));
    return res.status(201).json(order);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'internal error' });
  }
});

app.get('/orders', async (_req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM orders ORDER BY id');
    return res.json(rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'internal error' });
  }
});

// Must be declared before '/orders/:id' so that 'health' is not read as an id.
app.get('/orders/health', (_req, res) => res.json({ status: 'ok' }));

app.get('/orders/:id', async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: 'id must be an integer' });
  try {
    const { rows } = await pool.query('SELECT * FROM orders WHERE id = $1', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'order not found' });
    return res.json(rows[0]);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'internal error' });
  }
});

async function main() {
  await retry('postgres', async () => {
    await pool.query(`CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      customer_id TEXT NOT NULL,
      items JSONB NOT NULL,
      address TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  });
  await retry('redis', () => redis.connect());
  app.listen(PORT, () => console.log(`orders service listening on ${PORT}`));
}

main();
