/** 비공개 R2 의 파일 하나를 잠깐만 볼 수 있는 읽기 주소(AWS SigV4). 읽기(GET)만 만든다. 키 값은 서버 밖으로 나가지 않는다. */
import { createHash, createHmac } from 'node:crypto';

const encode = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const hmac = (key: string | Buffer, text: string) => createHmac('sha256', key).update(text).digest();

/** R2 설정이 없으면 null */
export function signedGet(key: string, seconds = 300, now = new Date()): string | null {
  const endpoint = (process.env.R2_ENDPOINT_URL ?? '').trim().replace(/\/+$/, '');
  const bucket = (process.env.R2_BUCKET ?? '').trim();
  const id = (process.env.R2_ACCESS_KEY_ID ?? '').trim();
  const secret = (process.env.R2_SECRET_ACCESS_KEY ?? '').trim();
  if (!endpoint || !bucket || !id || !secret) return null;
  const host = new URL(endpoint).host;
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, ''), day = stamp.slice(0, 8);
  const scope = `${day}/auto/s3/aws4_request`;
  const path = `/${[bucket, ...key.split('/')].map(encode).join('/')}`;
  const query = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'], ['X-Amz-Credential', `${id}/${scope}`], ['X-Amz-Date', stamp],
    ['X-Amz-Expires', String(seconds)], ['X-Amz-SignedHeaders', 'host'],
  ].map(([k, v]) => `${k}=${encode(v)}`).join('&');
  const request = ['GET', path, query, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const text = ['AWS4-HMAC-SHA256', stamp, scope, createHash('sha256').update(request).digest('hex')].join('\n');
  const signing = ['auto', 's3', 'aws4_request'].reduce<Buffer>((k, part) => hmac(k, part), hmac(`AWS4${secret}`, day));
  return `${endpoint}${path}?${query}&X-Amz-Signature=${hmac(signing, text).toString('hex')}`;
}
