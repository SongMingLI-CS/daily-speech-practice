/**
 * Strictly local storage substitute used with the project's real S3 client.
 * Retains this run's generated audio in memory. Ignores all credentials and
 * never prints any request data. Does not emulate authentication or billing.
 */
import { createServer } from "node:http";

export async function startObjectFixture() {
  if (
    process.env.PRACTICE_TEST_DISPOSABLE !== "1" ||
    process.env.R2_ENDPOINT !== "http://127.0.0.1:33673" ||
    process.env.R2_BUCKET_NAME !== "practice-fixture"
  )
    throw new Error("Invalid storage fixture");
  const state = {
    objects: new Map(),
    immutablePuts: 0,
    conflicts: 0,
    failedDeletes: 0,
    distort: false,
    rejectDeletion: false,
  };
  const server = createServer(async (req, res) => {
    const path = req.url?.split("?")[0];
    const failure = (code, name) => {
      res.writeHead(code, { "Content-Type": "application/xml" });
      res.end("<Error><Code>" + name + "</Code></Error>");
    };
    if (
      !/^\/practice-fixture\/audio\/[0-9a-f-]{36}\/[1-9]\d*\/[0-9a-f-]{36}\.(ogg|webm|m4a)$/.test(
        path || "",
      )
    )
      return failure(400, "InvalidArgument");
    try {
      const existing = state.objects.get(path);
      switch (req.method) {
        case "PUT": {
          if (req.headers["if-none-match"] !== "*") return failure(400, "InvalidRequest");
          const parts = [];
          for await (const data of req) parts.push(data);
          if (state.objects.has(path)) {
            state.conflicts++;
            return failure(412, "PreconditionFailed");
          }
          state.immutablePuts++;
          state.objects.set(path, Buffer.concat(parts));
          res.writeHead(200);
          res.end();
          return;
        }
        case "GET": {
          if (!existing) return failure(404, "NoSuchKey");
          if (req.headers.range !== "bytes=0-20971520") return failure(400, "InvalidRange");
          const payload = Buffer.from(existing);
          if (state.distort) payload[payload.length - 1] ^= 1;
          res.writeHead(206, {
            "Content-Length": payload.length,
            "Content-Range": "bytes 0-" + (payload.length - 1) + "/" + payload.length,
          });
          res.end(payload);
          return;
        }
        case "DELETE": {
          if (state.rejectDeletion) {
            state.failedDeletes++;
            return failure(403, "AccessDenied");
          }
          state.objects.delete(path);
          res.writeHead(204);
          res.end();
          return;
        }
        default:
          return failure(405, "MethodNotAllowed");
      }
    } catch {
      res.destroy();
    }
  });
  await new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(33673, "127.0.0.1", ok);
  });
  state.close = () => {
    server.closeAllConnections();
    server.close();
  };
  return state;
}
