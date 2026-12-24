// wrangler 설정에 적지 않는 비밀 값. `wrangler secret put` 으로 넣는다(docs/setup.md).
interface Env {
  TURNSTILE_SECRET?: string;
}
