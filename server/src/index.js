// Meal photo estimates for Macro Hub, run by AWS Lambda.
// The app is a public page, so it can't hold AI credentials. It sends a photo
// and/or a description here, and gets back estimated macros for each food.
import { AnthropicBedrock } from "@anthropic-ai/bedrock-sdk";
import Anthropic from "@anthropic-ai/sdk";
import { SCHEMA, SYSTEM } from "./prompt.js";
import { takeTurn } from "./usage.js";

const MAX_IMAGE = 3_000_000; // characters of base64, far above what the app sends
const MAX_DESCRIPTION = 600;

const claude = new AnthropicBedrock({ awsRegion: process.env.AWS_REGION, timeout: 35_000, maxRetries: 1 });

class UserError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function readMeal(event) {
  let body;
  try {
    body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, "base64").toString() : event.body);
  } catch { /* handled below */ }
  const description = typeof body?.description === "string" ? body.description.trim().slice(0, MAX_DESCRIPTION) : "";
  const image = typeof body?.image === "string" ? body.image : "";
  if (image.length > MAX_IMAGE) throw new UserError(413, "That photo is too large.");
  if (image && !/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(image)) throw new UserError(400, "That photo couldn't be read. Try a different one.");
  if (!image && !description) throw new UserError(400, "Add a photo or a description first.");
  return { image, description };
}

async function estimate({ image, description }) {
  const content = [];
  if (image) content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } });
  content.push({ type: "text", text: description ? `Estimate this meal. My description of it: ${description}` : "Estimate this meal." });
  const response = await claude.messages.create({
    model: process.env.MODEL_ID,
    max_tokens: 4000, // the answer is short, and this also caps what one estimate can cost
    system: SYSTEM,
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    messages: [{ role: "user", content }]
  });
  console.log(JSON.stringify({ model: response.model, stop: response.stop_reason, input: response.usage.input_tokens, output: response.usage.output_tokens }));
  if (response.stop_reason !== "end_turn") throw new Error(`Unusable reply: ${response.stop_reason}`);
  return JSON.parse(response.content.filter((block) => block.type === "text").map((block) => block.text).join(""));
}

function explain(error) {
  if (error instanceof UserError) return [error.status, error.message];
  console.error(error);
  if (error instanceof Anthropic.PermissionDeniedError || error instanceof Anthropic.AuthenticationError) return [502, "The AI isn't switched on for this app's AWS account yet."];
  if (error instanceof Anthropic.RateLimitError) return [503, "The AI is busy right now. Try again in a minute."];
  if (error instanceof Anthropic.APIConnectionError) return [504, "The AI took too long to answer. Try again."];
  return [502, "The estimate didn't work this time. Try again."];
}

// Failures where Claude did no work, so they shouldn't use up anyone's daily allowance.
const wasNotRun = (error) => error instanceof Anthropic.APIError && [401, 403, 404, 429, 500, 503, 529].includes(error.status);

export async function handler(event) {
  const reply = (statusCode, data) => ({ statusCode, headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
  const { method, sourceIp } = event.requestContext.http;
  if (method !== "POST") return reply(405, { message: "Macro Hub meal estimates are running." });
  if (event.headers.origin !== process.env.APP_ORIGIN) return reply(403, { message: "This address can't use the estimator." });
  try {
    const meal = readMeal(event);
    const turn = await takeTurn(sourceIp);
    if (turn.blocked === "person") throw new UserError(429, "You've used today's photo estimates. You can still type the macros in.");
    if (turn.blocked) throw new UserError(429, "Today's photo estimates are used up for everyone. You can still type the macros in.");
    try {
      return reply(200, await estimate(meal));
    } catch (error) {
      if (wasNotRun(error)) await turn.giveBack();
      throw error;
    }
  } catch (error) {
    const [status, message] = explain(error);
    return reply(status, { message });
  }
}
