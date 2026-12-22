// Runs the real handler against a stand-in for Bedrock and a local DynamoDB.
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, test } from "node:test";
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import dynalite from "dynalite";

const MEAL = { name: "Chicken bowl", foods: [{ name: "Chicken", portion: "6 oz", calories: 280, protein: 52, carbs: 0, fat: 6 }], confidence: "medium", assumptions: "Assumed no added oil." };
const PHOTO = "/9j/4AAQSkZJRgABAQ==";
const ORIGIN = "https://app.example";
let handler, db, bedrock, table, sent, answer;

const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`)));
const claudeReply = (text, stop_reason = "end_turn") => ({ status: 200, body: { id: "msg_1", type: "message", role: "assistant", model: "claude", content: [{ type: "thinking", thinking: "", signature: "x" }, { type: "text", text }], stop_reason, usage: { input_tokens: 10, output_tokens: 10 } } });
const call = async (body, { ip = "1.1.1.1", origin = ORIGIN, method = "POST" } = {}) => {
  const result = await handler({ headers: { origin }, requestContext: { http: { method, sourceIp: ip } }, body: typeof body === "string" ? body : JSON.stringify(body), isBase64Encoded: false });
  return { status: result.statusCode, ...JSON.parse(result.body) };
};

before(async () => {
  bedrock = http.createServer((request, response) => {
    let data = "";
    request.on("data", (chunk) => { data += chunk; });
    request.on("end", () => {
      sent.push({ url: decodeURIComponent(request.url), body: JSON.parse(data), auth: request.headers.authorization });
      response.writeHead(answer.status, { "content-type": "application/json" });
      response.end(JSON.stringify(answer.body));
    });
  });
  table = dynalite({ createTableMs: 0, deleteTableMs: 0 });
  Object.assign(process.env, {
    AWS_REGION: "us-east-1", AWS_ACCESS_KEY_ID: "test", AWS_SECRET_ACCESS_KEY: "test", NO_PROXY: "127.0.0.1",
    ANTHROPIC_BEDROCK_BASE_URL: await listen(bedrock), AWS_ENDPOINT_URL_DYNAMODB: await listen(table),
    MODEL_ID: "global.anthropic.claude-opus-5-5", USAGE_TABLE: "usage", APP_ORIGIN: ORIGIN, DAILY_LIMIT: "5", DAILY_LIMIT_PER_PERSON: "3"
  });
  db = new DynamoDBClient({});
  ({ handler } = await import("../src/index.js"));
});
after(() => { bedrock.closeAllConnections(); bedrock.close(); table.close(); db.destroy(); });

beforeEach(async () => {
  sent = [];
  answer = claudeReply(JSON.stringify(MEAL));
  await db.send(new DeleteTableCommand({ TableName: "usage" })).catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 30));
  await db.send(new CreateTableCommand({ TableName: "usage", BillingMode: "PAY_PER_REQUEST", AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }], KeySchema: [{ AttributeName: "id", KeyType: "HASH" }] }));
  await new Promise((resolve) => setTimeout(resolve, 30));
});

test("sends the photo and description to Claude and returns the foods", async () => {
  const result = await call({ image: PHOTO, description: "with ranch" });
  assert.deepEqual(result, { status: 200, ...MEAL });
  assert.match(sent[0].url, /global\.anthropic\.claude-opus-5-5\/invoke$/);
  assert.match(sent[0].auth, /^AWS4-HMAC-SHA256/);
  const [photo, words] = sent[0].body.messages[0].content;
  assert.equal(photo.source.data, PHOTO);
  assert.match(words.text, /with ranch/);
});

test("works from a description alone", async () => {
  assert.equal((await call({ description: "two eggs" })).status, 200);
  assert.equal(sent[0].body.messages[0].content.length, 1);
});

test("rejects other sites, other methods and bad input without calling Claude", async () => {
  assert.equal((await call({ description: "x" }, { origin: "https://other.example" })).status, 403);
  assert.equal((await call({}, { method: "GET" })).status, 405);
  assert.equal((await call({})).status, 400);
  assert.equal((await call("not json")).status, 400);
  assert.equal((await call({ image: "PHN2Zz4=" })).status, 400);
  assert.equal((await call({ image: `/9j/${"A".repeat(3_000_001)}` })).status, 413);
  assert.equal(sent.length, 0);
});

test("stops one person at their limit, even when requests arrive together", async () => {
  const results = await Promise.all(Array.from({ length: 6 }, () => call({ description: "x" })));
  assert.equal(results.filter((result) => result.status === 200).length, 3);
  const blocked = results.filter((result) => result.status === 429);
  assert.equal(blocked.length, 3);
  assert.match(blocked[0].message, /You've used today's/);
  assert.equal(sent.length, 3);
});

test("stops everyone at the shared limit", async () => {
  const results = await Promise.all(Array.from({ length: 9 }, (_, index) => call({ description: "x" }, { ip: `2.2.2.${index}` })));
  assert.equal(results.filter((result) => result.status === 200).length, 5);
  assert.equal(sent.length, 5);
});

test("gives the turn back when Claude never ran", async () => {
  answer = { status: 403, body: { message: "Model access is denied" } };
  for (let index = 0; index < 4; index += 1) assert.equal((await call({ description: "x" })).status, 502);
  answer = claudeReply(JSON.stringify(MEAL));
  assert.equal((await call({ description: "x" })).status, 200);
});

test("explains a cut-off reply instead of returning broken data", async () => {
  answer = claudeReply('{"name":"Chi', "max_tokens");
  const result = await call({ description: "x" });
  assert.equal(result.status, 502);
  assert.match(result.message, /Try again/);
});
