import { it, expect } from "vitest";
import { isServiceEndpoint } from "./service-endpoint";
it.each([
  "https://transcribe.invalid/v1",
  "http://127.0.0.1:33672/v1",
  "http://[::1]:3000",
  "http://localhost:8080",
])("allows TLS or loopback %s", (url) => {
  expect(isServiceEndpoint(url)).toBe(true);
});
it.each([
  "http://media.invalid",
  "https://",
  "http://localhost.invalid",
  "file:///app",
  "https://user@media.invalid",
  "https://media.invalid?debug=true",
  "https://media.invalid#path",
])("rejects insecure or ambiguous bases %s", (url) => {
  expect(isServiceEndpoint(url)).toBe(false);
});
