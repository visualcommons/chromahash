import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { type RequestListener, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  CorpusFetchError,
  CorpusPinError,
  ensurePinnedFixture,
  politeFetch,
} from "./corpus-pin.ts";

const digest = (s: string) => createHash("sha256").update(s).digest("hex");

/** Run `body` against a local server and a scratch folder. */
async function serving(
  handler: RequestListener,
  body: (url: string, dir: string) => Promise<void>,
): Promise<void> {
  const server = createServer(handler);
  await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
  const dir = await mkdtemp(path.join(os.tmpdir(), "pin-"));
  try {
    const { port } = server.address() as AddressInfo;
    await body(`http://127.0.0.1:${port}/a.png`, dir);
  } finally {
    server.close();
    await rm(dir, { recursive: true });
  }
}

test("a fixture is downloaded once, then only checked", async () => {
  let requests = 0;
  await serving(
    (_, res) => {
      requests++;
      res.end("picture");
    },
    async (url, dir) => {
      const filePath = path.join(dir, "a.png");
      const pin = { filePath, url, sha256: digest("picture"), label: "a" };
      await ensurePinnedFixture(pin);
      await ensurePinnedFixture(pin);
      assert.equal(requests, 1);
      assert.equal(await readFile(filePath, "utf8"), "picture");
      await writeFile(filePath, "tampered");
      await assert.rejects(ensurePinnedFixture(pin), CorpusPinError);
    },
  );
});

test("wrong bytes are never written", async () => {
  await serving(
    (_, res) => res.end("something else"),
    async (url, dir) => {
      const filePath = path.join(dir, "a.png");
      const pin = { filePath, url, sha256: digest("picture"), label: "a" };
      await assert.rejects(ensurePinnedFixture(pin), CorpusPinError);
      await assert.rejects(readFile(filePath), /ENOENT/);
    },
  );
});

test("a busy host is retried, a long wait or a missing file is not", async () => {
  const answers: [number, string][] = [
    [503, "0"],
    [200, "0"],
    [429, "600"],
    [404, "0"],
  ];
  let used = 0;
  await serving(
    (_, res) => {
      const [status, wait] = answers[used++] ?? [500, "0"];
      res.writeHead(status, { "retry-after": wait }).end("ok");
    },
    async (url) => {
      assert.equal((await politeFetch(url, 60)).toString(), "ok");
      await assert.rejects(politeFetch(url, 60), /asked to wait 600 s/);
      await assert.rejects(politeFetch(url, 60), CorpusFetchError);
      assert.equal(used, answers.length);
    },
  );
});
