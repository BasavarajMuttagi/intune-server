import 'dotenv/config'
import { redis } from '../src/lib/redis.js'

async function testUpstashRedis() {
  console.log('Testing Upstash Redis connection...')
  await redis.set('foo', 'bar')
  const val = await redis.get('foo')
  console.log('Retrieved foo =', val)

  if (val === 'bar') {
    console.log('✅ Upstash Redis is connected and working successfully!')
  } else {
    console.error('❌ Value mismatch in Redis test')
  }
}

testUpstashRedis().catch((err) => {
  console.error('❌ Redis test failed:', err)
  process.exit(1)
})
