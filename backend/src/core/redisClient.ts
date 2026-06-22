import Redis from 'ioredis';

const redis = new Redis({
  host: '127.0.0.1',
  port: 6379,
  lazyConnect: true,
});

redis.on('error', (err) => {
  console.error('[redis] connection error:', err.message);
});

export { redis };
