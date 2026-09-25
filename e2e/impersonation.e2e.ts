import * as fs from "node:fs";
import { expect, test } from "@playwright/test";
import {
  clickDownload,
  jobLog,
  launchFetchlane,
  probe,
  waitForFinishedJob,
  type Fetchlane,
} from "./app";

// Echoes the TLS and HTTP/2 fingerprint of the request it receives as JSON.
// yt-dlp treats it as a direct file, so the download *is* the fingerprint
// Fetchlane's download path presented (through its local safe proxy).
const FINGERPRINT_ECHO = "https://tls.peet.ws/api/all";

// Chrome's JA4: TLS 1.3, SNI, 15 ciphers, 16 extensions, ALPN h2, followed by
// the hash of Chrome's cipher list. Plain yt-dlp presents Python's instead
// (t13d1813h1_5103eae14fdb_...). The User-Agent alone proves nothing: yt-dlp
// claims to be Chrome there even without impersonation.
const CHROME_JA4_PREFIX = "t13d1516h2_8daaf6152771_";
// Chrome's HTTP/2 SETTINGS, window update, and pseudo-header order.
const CHROME_HTTP2_FINGERPRINT =
  "1:65536;2:0;4:6291456;6:262144|15663105|0|m,a,s,p";

interface Fingerprint {
  http_version: string;
  tls: { ja4: string };
  http2?: { akamai_fingerprint: string };
}

let fetchlane: Fetchlane;

test.beforeEach(async () => {
  fetchlane = await launchFetchlane();
});

test.afterEach(async () => {
  await fetchlane?.close();
});

test("downloads with Chrome's TLS and HTTP/2 fingerprint", async () => {
  const { page } = fetchlane;

  await probe(page, FINGERPRINT_ECHO);
  await clickDownload(page);
  const job = await waitForFinishedJob(page);
  expect(job.state, jobLog(fetchlane, job)).toBe("completed");

  const fingerprint = JSON.parse(
    fs.readFileSync(job.outputFile!, "utf8"),
  ) as Fingerprint;
  expect(fingerprint.http_version).toBe("h2");
  expect(
    fingerprint.tls.ja4.startsWith(CHROME_JA4_PREFIX),
    fingerprint.tls.ja4,
  ).toBe(true);
  expect(fingerprint.http2?.akamai_fingerprint).toBe(CHROME_HTTP2_FINGERPRINT);
});
