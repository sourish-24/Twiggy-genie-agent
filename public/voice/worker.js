/* TinyASR API v10. Single-threaded, no shared memory or cross-origin isolation. */
const assetBase =
  "https://twiggy-voice-assets.vercel.app/tinyasr/v10-82df8aa-688bb32/";
const assets = {
  "tinyasr-relaxed.wasm": [
    881201,
    "02f5b68c069a71596817992adfdfeb1657e979b39fdb9463c48ecbef7acf1e1d",
  ],
  "tinyasr.wasm": [
    885977,
    "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7",
  ],
  "en-ru-uk.tzf.gz": [
    33400935,
    "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
  ],
  "hi-mr-ur.tzf.gz": [
    31845582,
    "e3e961db0dfb0fc7508b70015280a1e7aae97d5a458840ca08b7d475e59a94ed",
  ],
  "silero_vad.onnx.gz": [
    1936861,
    "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
  ],
};
const languages = { en: "en-ru-uk.tzf.gz", hi: "hi-mr-ur.tzf.gz" };
const vad = "silero_vad.onnx.gz";
const total = 881201 + 33400935 + 31845582 + 1936861;
let completed = 0;
let cache, mirror, api;
const compressed = new Map();

async function asset(name) {
  const url = mirror + name;
  const [size, hash] = assets[name];
  const key = new URL("/voice/cache/" + hash, self.location.origin);
  const hit = await cache?.match(key).catch(() => null);
  const response =
    hit ||
    (await fetch(url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(180000),
    }));
  if (!response.ok) throw Error("Download failed");
  const reader = response.body.getReader();
  const data = new Uint8Array(size);
  let offset = 0,
    last = -1;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    data.set(value, offset);
    offset += value.length;
    const percent = Math.min(
      99,
      Math.floor((100 * (completed + offset)) / total),
    );
    if (last !== percent) postMessage({ type: "progress", percent });
    last = percent;
  }
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  if (
    offset !== size ||
    digest.some((v, i) => v !== parseInt(hash.slice(2 * i, 2 * i + 2), 16))
  ) {
    if (hit) await cache.delete(key);
    throw Error("Unexpected voice file");
  }
  if (!hit) await cache?.put(key, new Response(data)).catch(() => {});
  completed += size;
  return data;
}

async function prepare(base) {
  mirror = base ? base.replace(/\/?$/, "/") : assetBase;
  try {
    cache = await caches.open("twiggy-tinyasr-v10");
  } catch {
    /* Private browsing */
  }
  let wasm = await asset("tinyasr-relaxed.wasm").catch(() => null);
  if (!wasm || !WebAssembly.validate(wasm)) {
    completed = 0;
    wasm = await asset("tinyasr.wasm");
  }
  const { instance } = await WebAssembly.instantiate(wasm, {
    env: { now: () => performance.now() / 1000 },
  });
  api = instance.exports;
  if (api.tinyasr_version() !== 10) throw Error("Incompatible voice engine");
  for (const name of [vad, ...Object.values(languages)])
    compressed.set(name, await asset(name));
}

// Inflate straight into the WASM allocation. The gzip trailer holds the size
// of these pinned, single-member files. Recreate views after memory growth.
async function inflate(name) {
  const bytes = compressed.get(name);
  const size = new DataView(bytes.buffer).getUint32(bytes.length - 4, true);
  const ptr = api.tinyasr_alloc(size);
  const reader = new Response(bytes).body
    .pipeThrough(new DecompressionStream("gzip"))
    .getReader();
  const target = new Uint8Array(api.memory.buffer, ptr, size);
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    target.set(value, offset);
    offset += value.length;
  }
  if (offset !== size) throw Error("Incomplete model");
  return [ptr, size];
}

function put(bytes) {
  const ptr = api.tinyasr_alloc(bytes.byteLength);
  new Uint8Array(api.memory.buffer, ptr, bytes.byteLength).set(bytes);
  return [ptr, bytes.byteLength];
}
const cString = (text) => put(new TextEncoder().encode(text + "\0"));
function read(ptr) {
  const memory = new Uint8Array(api.memory.buffer);
  return new TextDecoder().decode(memory.subarray(ptr, memory.indexOf(0, ptr)));
}

async function recognize(language, pcm, names) {
  const modelBytes = await inflate(languages[language]);
  const vadBytes = await inflate(vad);
  const err = api.tinyasr_alloc(512);
  const model = api.tinyasr_load(...modelBytes, ...vadBytes, err, 512);
  api.tinyasr_dealloc(...modelBytes);
  api.tinyasr_dealloc(...vadBytes);
  if (!model) throw Error(read(err));
  const code = cString(language);
  const file = api.tinyasr_file_new(model, code[0], 4, err, 512);
  api.tinyasr_dealloc(...code);
  if (!file) throw Error(read(err));
  api.tinyasr_dealloc(err, 512);
  try {
    if (names.length) {
      const context = cString(names.join("\n"));
      api.tinyasr_file_set_context(file, context[0], 0, 0, 0);
      api.tinyasr_dealloc(...context);
    }
    let text = "";
    function drain() {
      for (let ptr; (ptr = api.tinyasr_file_next(file));) {
        for (const word of JSON.parse(read(ptr))) {
          text += (word.join ? "" : " ") + word.text;
        }
      }
    }
    // Feed bounded buffers to the SAME recognition, never split the note.
    for (let i = 0; i < pcm.length; i += 80000) {
      const block = pcm.subarray(i, i + 80000);
      const bytes = put(
        new Uint8Array(block.buffer, block.byteOffset, block.byteLength),
      );
      api.tinyasr_file_push(file, bytes[0], block.length);
      api.tinyasr_dealloc(...bytes);
      drain();
    }
    api.tinyasr_file_finish(file);
    drain();
    return text.trim();
  } finally {
    api.tinyasr_file_free(file);
    api.tinyasr_free(model);
  }
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === "prepare") {
      await prepare(data.base);
      postMessage({ type: "ready" });
    } else {
      const en = await recognize("en", data.pcm, data.names);
      const hi = await recognize("hi", data.pcm, data.names);
      postMessage({ type: "result", en, hi });
    }
  } catch {
    postMessage({ type: "error" });
  }
};
