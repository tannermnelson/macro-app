# Meal photo AI: setup guide

The app sends a meal photo and description to a small function in your AWS account. The function asks Claude for the macros and sends them back. Your AWS sign-in never goes into the app.

Setup takes about 20 minutes, once. You do it in a web browser, preferably on a computer.

## What it costs

These are estimates. No real photo has been run yet, so check the first few against your AWS bill. Each assumes one phone-size photo.

| Claude model | Per photo | 3 photos a day for a month |
|---|---|---|
| Opus 5.5 (set up by default) | about 3 to 4 cents | about $3 |
| Sonnet 5.5 | about 2 cents | about $1.50 |
| Haiku 5.5 | about a tenth of a cent | about 10 cents |

The AWS parts around it should cost pennies a month at this size.

Three things limit the bill:

- 60 estimates a day for everyone together. With Opus that is roughly $2 on the busiest possible day.
- 15 estimates a day from one internet connection. People on the same Wi-Fi share this.
- An email when the account's monthly bill nears $10. This only warns you. It doesn't stop anything.

## Before you start

- Have an AWS account with a payment card on it, and sign in as an administrator.
- In the top right of the AWS page, set the region to **US East (N. Virginia)**.
- Merge the pull request that added this folder. Until step 4, the app shows no AI button.

## 1. Switch on Claude

1. Search for **Amazon Bedrock** in the AWS search bar and open it.
2. Open **Models** (or **Model catalog**), choose **Claude Opus 5.5**, and click **Open in Workbench** (or the playground).
3. Send any message, such as "hi".

The first message accepts the model's terms and starts the subscription. AWS says this can take up to 15 minutes. If you see an access error, wait and send it again.

## 2. Create the function

1. Open **CloudShell**, the `>_` icon at the top of the AWS page. Wait for the prompt.
2. Paste this, with your own email address in place of `you@example.com`:

```bash
git clone https://github.com/tannermnelson/macro-app.git
cd macro-app/server
sam build && sam deploy --stack-name macro-hub-meal-ai --resolve-s3 --capabilities CAPABILITY_IAM --no-confirm-changeset --parameter-overrides AlertEmail=you@example.com
```

It takes a few minutes. At the end, copy the address next to **EstimateUrl**. It looks like `https://abc123.lambda-url.us-east-1.on.aws/`.

## 3. Check that it works

Paste this in CloudShell, with your address in place of `YOUR_URL`:

```bash
curl -s YOUR_URL -H "origin: https://tannermnelson.github.io" -H "content-type: application/json" -d '{"description":"two scrambled eggs and buttered toast"}'
```

You should get back a list of foods with macros. This costs a cent or two.

## 4. Turn on the button in the app

Send the address to Claude in the project. It isn't a password. Claude puts it in `MEAL_AI_URL` in `index.html`, raises the version in `sw.js`, and opens a pull request. When you merge that, everyone gets the button.

## Changing things later

Run the `sam deploy` command again from `macro-app/server` with extra settings after `AlertEmail=...`:

- Limits: `DailyLimit=100 DailyLimitPerPerson=20`
- Cheaper model: `Model=anthropic.claude-sonnet-5-5` or `Model=anthropic.claude-haiku-5-5`, after doing step 1 for that model.

If CloudShell has forgotten the folder, run the `git clone` line first.

To switch everything off, run `sam delete --stack-name macro-hub-meal-ai`. The app then says it can't reach the AI, and typing macros in still works.

## If something goes wrong

| What you see | What to do |
|---|---|
| "The AI isn't switched on for this app's AWS account yet" | Repeat step 1, then wait 15 minutes |
| "This address can't use the estimator" | The app was opened from a different address than `AppOrigin` in `template.yaml` |
| "Today's photo estimates are used up for everyone" | Raise `DailyLimit`, or wait. The count resets at midnight UTC |
| Anything else | In AWS, open CloudWatch, then Log groups, then the one with `macro-hub-meal-ai` in its name |

## Privacy

Photos and descriptions go to Claude through your AWS account. The function doesn't save them, but AWS may keep them for abuse checks under its [data retention rules](https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html). It keeps each visitor's internet address for about two days, to count the daily limit. A small copy of each photo is saved on the person's own phone.

Claude Opus 5.6 is newer and costs the same, but AWS only allows it after you turn on up to 30 days of storage for everything sent to it. That's why this uses 5.5.

## For developers

`npm install && npm test` runs the function against a stand-in for Claude and a local database.

Sources: [model access](https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html), [Claude model IDs and routing](https://platform.claude.com/docs/en/build-with-claude/claude-on-amazon-bedrock-legacy), [Bedrock pricing](https://aws.amazon.com/bedrock/pricing/).
