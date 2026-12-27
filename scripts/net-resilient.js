'use strict';

/**
 * 网络兜底模块（解决本机 DNS 抖动导致的全站「连不上」）
 *
 * 背景：家里路由器的 DNS（192.168.3.1）时常超时，Node 的 getaddrinfo 一超时就抛 ENOTFOUND，
 * 而同一时刻用公共 DNS（223.5.5.5 等）却能正常解析。fetch 无法指定解析器，
 * 所以这里用 node:http(s).request + 自定义 lookup：系统解析失败时自动改用公共 DNS，
 * 只取 IPv4（本机 IPv6 常不可达），并把结果缓存 10 分钟，减少解析次数。
 */

const dns = require('node:dns');
const net = require('node:net');
const http = require('node:http');
const https = require('node:https');
const zlib = require('node:zlib');
const { Readable } = require('node:stream');

const PUBLIC_DNS = ['223.5.5.5', '119.29.29.29', '114.114.114.114', '180.76.76.76'];
const TTL = 10 * 60 * 1000;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const ipCache = new Map();

function systemLookup(host) {
  return new Promise((resolve, reject) => {
    dns.lookup(host, { family: 4 }, (err, address) => {
      if (err || !address) reject(err || new Error('empty'));
      else resolve(address);
    });
  });
}

/** 用公共 DNS 逐个试，第一个成功的 IPv4 胜出（c-ares，绕开系统解析器） */
function publicLookup(host) {
  return new Promise((resolve, reject) => {
    let index = 0;
    const next = () => {
      if (index >= PUBLIC_DNS.length) {
        reject(new Error(`${host} 解析失败（系统 DNS 与公共 DNS 均无结果）`));
        return;
      }
      const server = PUBLIC_DNS[index++];
      let resolver;
      try {
        resolver = new dns.Resolver({ timeout: 2500, tries: 1 });
        resolver.setServers([server]);
      } catch {
        next();
        return;
      }
      resolver.resolve4(host, (err, ips) => {
        if (err || !ips || !ips.length) next();
        else resolve(ips[0]);
      });
    };
    next();
  });
}

async function resolveIPv4(host) {
  if (!host) throw new Error('缺少域名');
  if (net.isIP(host)) return host;
  const hit = ipCache.get(host);
  if (hit && Date.now() - hit.at < TTL) return hit.ip;
  let ip = null;
  try {
    ip = await systemLookup(host);
  } catch {
    ip = null;
  }
  if (!ip) ip = await publicLookup(host);
  ipCache.set(host, { ip, at: Date.now() });
  return ip;
}

function decode(res) {
  const enc = String(res.headers['content-encoding'] || '').toLowerCase();
  if (enc.includes('br')) return res.pipe(zlib.createBrotliDecompress());
  if (enc.includes('gzip')) return res.pipe(zlib.createGunzip());
  if (enc.includes('deflate')) return res.pipe(zlib.createInflate());
  return res;
}

function once(url, { method = 'GET', headers = {}, body, timeout = 30000, ip, wantStream = false } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const isHttps = u.protocol === 'https:';
    const mod = isHttps ? https : http;
    const lookup = (hostname, options, cb) => {
      if (options && typeof options === 'object' && options.all) cb(null, [{ address: ip, family: 4 }]);
      else cb(null, ip, 4);
    };
    const opts = {
      method,
      host: u.hostname,
      port: u.port || (isHttps ? 443 : 80),
      path: `${u.pathname}${u.search || ''}`,
      headers: {
        'user-agent': UA,
        'accept-encoding': 'gzip, deflate, br',
        ...headers
      },
      timeout,
      lookup
    };
    if (isHttps) opts.servername = u.hostname;

    const req = mod.request(opts, (res) => {
      const status = res.statusCode || 0;
      const location = res.headers.location;
      if (location && [301, 302, 303, 307, 308].includes(status)) {
        res.resume();
        resolve({ status, location });
        return;
      }
      const stream = decode(res);
      if (wantStream) {
        resolve({ status, headers: res.headers, body: Readable.toWeb(stream) });
        return;
      }
      const chunks = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('end', () => {
        const raw = Buffer.concat(chunks);
        resolve({ status, headers: res.headers, text: raw.toString('utf8'), raw });
      });
      stream.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('ETIMEDOUT')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

/**
 * fetch 兼容封装：返回 { ok, status, headers, text(), json(), body }
 * 与全局 fetch 的唯一区别：DNS 失败会自动走公共 DNS，且优先 IPv4。
 */
async function netFetch(input, init = {}) {
  let url = String(input);
  const method = (init.method || 'GET').toUpperCase();
  const headers = { ...(init.headers || {}) };
  const body = init.body;
  const timeout = init.timeout || 30000;
  const wantStream = Boolean(init.stream);
  let currentMethod = method;
  let currentBody = body;

  for (let hop = 0; hop <= 4; hop++) {
    const ip = await resolveIPv4(new URL(url).hostname);
    const res = await once(url, { method: currentMethod, headers, body: currentBody, timeout, ip, wantStream });
    if (res.location) {
      url = new URL(res.location, url).href;
      if (res.status === 303) {
        currentMethod = 'GET';
        currentBody = undefined;
      }
      continue;
    }
    if (wantStream) {
      return { ok: res.status >= 200 && res.status < 300, status: res.status, headers: res.headers, body: res.body };
    }
    const text = res.text;
    const raw = Buffer.isBuffer(res.raw) ? res.raw : Buffer.from(text, 'utf8');
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      headers: res.headers,
      text: async () => text,
      json: async () => JSON.parse(text),
      // 二进制接口（音频/图片）要的就是它
      arrayBuffer: async () => raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
      buffer: async () => raw
    };
  }
  throw new Error('重定向次数过多');
}

/**
 * 给全局 dns.lookup 打补丁：系统解析失败时自动换公共 DNS。
 * 装上之后，全局 fetch / https / undici（含流式 SSE、FormData 上传）都能受益，
 * 不必逐个改调用点。
 */
function installDnsFallback() {
  if (dns.lookup.__resilient) return;
  const original = dns.lookup;

  const patched = function lookup(hostname, options, callback) {
    let opts = options;
    let cb = callback;
    if (typeof opts === 'function') {
      cb = opts;
      opts = {};
    }
    opts = opts || {};
    if (net.isIP(hostname)) return original.call(dns, hostname, opts, cb);
    original.call(dns, hostname, opts, (err, address, family) => {
      if (!err && address) return cb(null, address, family);
      resolveIPv4(hostname)
        .then((ip) => {
          if (opts.all) cb(null, [{ address: ip, family: 4 }]);
          else cb(null, ip, 4);
        })
        .catch(() => cb(err || Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })));
    });
  };
  patched.__resilient = true;
  dns.lookup = patched;

  if (dns.promises && dns.promises.lookup) {
    const origP = dns.promises.lookup.bind(dns.promises);
    dns.promises.lookup = async (hostname, options = {}) => {
      if (net.isIP(hostname)) return origP(hostname, options);
      try {
        return await origP(hostname, options);
      } catch (err) {
        const ip = await resolveIPv4(hostname);
        return options.all ? [{ address: ip, family: 4 }] : { address: ip, family: 4 };
      }
    };
  }
}

module.exports = { netFetch, resolveIPv4, installDnsFallback, PUBLIC_DNS };
