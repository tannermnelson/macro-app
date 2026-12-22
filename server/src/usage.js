// Daily counters in DynamoDB. Each update is atomic, so the limits hold
// even when several photos arrive at once. Old days delete themselves.
import { ConditionalCheckFailedException, DynamoDBClient, UpdateItemCommand } from "@aws-sdk/client-dynamodb";

const db = new DynamoDBClient({});

async function add(id, amount, limit) {
  try {
    await db.send(new UpdateItemCommand({
      TableName: process.env.USAGE_TABLE,
      Key: { id: { S: id } },
      UpdateExpression: "ADD #used :amount SET #expires = :expires",
      ...(limit !== undefined && { ConditionExpression: "attribute_not_exists(#used) OR #used < :limit" }),
      ExpressionAttributeNames: { "#used": "used", "#expires": "expires" },
      ExpressionAttributeValues: {
        ":amount": { N: String(amount) },
        ":expires": { N: String(Math.floor(Date.now() / 1000) + 2 * 86400) },
        ...(limit !== undefined && { ":limit": { N: String(limit) } })
      }
    }));
    return true;
  } catch (error) {
    if (error instanceof ConditionalCheckFailedException) return false;
    throw error;
  }
}

// Returns which limit was hit ("person" or "everyone"), or a function that gives the turn back.
export async function takeTurn(person) {
  const day = new Date().toISOString().slice(0, 10);
  const mine = `${day}#${person}`;
  const all = `${day}#everyone`;
  if (!(await add(mine, 1, Number(process.env.DAILY_LIMIT_PER_PERSON)))) return { blocked: "person" };
  if (!(await add(all, 1, Number(process.env.DAILY_LIMIT)))) {
    await add(mine, -1);
    return { blocked: "everyone" };
  }
  return { giveBack: () => Promise.all([add(mine, -1), add(all, -1)]) };
}
