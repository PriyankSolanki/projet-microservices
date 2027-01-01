const express = require('express');
const { createClient } = require('redis');

const PORT = process.env.PORT || 3000;
const EVENTS_KEY = process.env.EVENTS_KEY || 'events:orders';

// Projection: the shipping service only keeps what it needs (orderId + address).
const shipments = new Map();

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

// Consume events from the Redis list (FIFO: LPUSH on the producer side, BRPOP here).
async function consumeEvents() {
  for (;;) {
    try {
      const item = await redis.brPop(EVENTS_KEY, 0);
      if (!item) continue;
      const event = JSON.parse(item.element);
      if (event.type === 'order.created') {
        const { orderId, address } = event.data;
        shipments.set(String(orderId), { orderId, address, status: 'PENDING' });
        console.log(`shipment created for order ${orderId}`);
      }
    } catch (err) {
      console.error('event consumption error:', err.message);
      await sleep(2000);
    }
  }
}

const app = express();

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

app.get('/shipments', (_req, res) => res.json([...shipments.values()]));

app.get('/shipments/:orderId', (req, res) => {
  const shipment = shipments.get(req.params.orderId);
  if (!shipment) return res.status(404).json({ error: 'shipment not found' });
  return res.json(shipment);
});

async function main() {
  await retry('redis', () => redis.connect());
  consumeEvents();
  app.listen(PORT, () => console.log(`shipping service listening on ${PORT}`));
}

main();
