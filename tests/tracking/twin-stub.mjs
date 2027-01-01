/**
 * 눌러 보기 시험에서 트윈 대신 켜는 작은 서버(127.0.0.1 만). 운영 트윈에는 닿지 않는다.
 * 미리보기(preview.html)는 이 컴퓨터의 트윈 사이트 폴더를 읽어 그대로 보여 주고, 인쇄 화면은 빈 쪽으로 대신한다.
 * 문제 그림은 image(교재, 번호) 가 준 주소로 넘기고, 없으면 빈 그림을 준다.
 */
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';

export const TWIN_SITE = process.env.TWIN_SITE ?? 'D:/변형문제/site';
const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.woff2': 'font/woff2' };
const EMPTY = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="90"><text x="12" y="50" font-size="16" fill="#666">문제 그림 자리</text></svg>';

export async function startTwinStub({ port, fix, image }) {
  /** 인쇄 화면으로 온 주소 */
  const printed = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://twin'), send = (type, body, status = 200, more = {}) => { response.writeHead(status, { 'content-type': type, ...more }); response.end(body); };
    if (url.pathname === '/find.html') { printed.push(url.search); return send(TYPE['.html'], '<!doctype html><title>인쇄</title>인쇄 화면 자리'); }
    if (url.pathname === '/api/img') {
      const to = await image(url.searchParams.get('b'), url.searchParams.get('n')).catch(() => null);
      return to ? send('text/plain', '', 302, { location: to }) : send('image/svg+xml', EMPTY);
    }
    if (request.headers['sec-fetch-dest'] === 'image') return send('image/svg+xml', EMPTY);
    if (url.pathname.startsWith('/api/')) return send('application/json', '{}');
    const file = path.join(TWIN_SITE, path.normalize(decodeURIComponent(url.pathname)));
    try {
      let body = await readFile(file);
      if (url.pathname === '/preview.js') body = body.toString().replace("'https://fix.kangmath.com'", `'${fix}'`); // 이 시험의 사이트와만 주고받게
      if (url.pathname === '/preview.html') body = body.toString().replace(/<link rel="stylesheet" as="style"[^>]*>/, ''); // 바깥 글꼴은 받지 않는다
      send(TYPE[path.extname(file)] ?? 'application/octet-stream', body);
    } catch { send('text/plain', '', 404); }
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', done); });
  return { printed, close: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }) };
}
