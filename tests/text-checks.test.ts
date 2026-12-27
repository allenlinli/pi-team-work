import assert from "node:assert/strict";
import { test } from "node:test";
import { checkTrackerComment } from "../src/tracker-comment.ts";
import type { TeamWorkParams } from "../src/params.ts";
import "./temp.ts";

// What may be posted to a tracker, checked on the text alone (TWR-F001, TWR-F008).

const refusal = async (text: string, env: NodeJS.ProcessEnv = {}): Promise<string | undefined> => {
	try {
		await checkTrackerComment({ action: "comment" } as TeamWorkParams, env, async () => "wayne930242", [text]);
		return undefined;
	} catch (error) {
		return (error as Error).message;
	}
};

const r = (n: number) => "a1B2c3D4e5F6g7H8i9J0kLmNoPqRsTuVwXyZ".repeat(9).slice(0, n);
const hex = (n: number) => "0f1e2d3c4b5a69788796a5b4c3d2e1f0".repeat(4).slice(0, n);
const PW = "Sup3rS3cretPw";

const SECRETS: [rule: RegExp, secret: string, env?: NodeJS.ProcessEnv, before?: string][] = [
	[/URL with a password/, "postgres://app:pw@host/db"],
	[/URL with a password/, `https://oauth2:${r(24)}@gitlab.com/x/y.git`],
	[/URL with a password/, `DATABASE_URL=postgres://app:${PW}@db.internal:5432/app`],
	[/Authorization header|bearer token/i, `Authorization: Bearer ${r(40)}`],
	[/bearer token/, `Bearer ${r(40)}`],
	[/Authorization header/, "Authorization: Basic YXBwOlN1cDNyUzNjcmV0UHc="],
	[/assignment to a secret's name/, `R2_SECRET_ACCESS_KEY=${hex(64)}`],
	[/assignment to a secret's name/, `export DB_PASSWORD="${PW}"`],
	[/assignment to a secret's name/, `DEPLOY_TOKEN: ${r(20)}`],
	[/Trello/, `ATTA${hex(60)}`],
	[/OpenAI|Anthropic|OpenRouter/, `sk-svcacct-${r(60)}`],
	[/OpenAI|Anthropic|OpenRouter/, `sk-or-v1-${hex(64)}`],
	[/OpenAI|Anthropic|OpenRouter/, `sk-ant-api03-${r(40)}`],
	[/OpenAI|Anthropic|OpenRouter/, `sk-${r(48)}`],
	[/Stripe/, `sk_test_${r(24)}`],
	[/Stripe/, `whsec_${r(32)}`],
	[/GitLab/, `glrt-${r(20)}`],
	[/GitLab/, `glpat-${r(20)}`],
	[/GitHub/, `ghp_${r(36)}`],
	[/GitHub/, `github_pat_${r(22)}_${r(59)}`],
	[/Hugging Face/, `hf_${r(34)}`],
	[/Tailscale/, `tskey-api-${r(12)}-${r(32)}`],
	[/Slack/, `https://hooks.slack.com/services/T000/B000/${r(24)}`],
	[/Slack/, `xoxb-1234567890-${r(12)}`],
	[/Linear/, `lin_api_${r(40)}`],
	[/npm/, `npm_${r(36)}`],
	[/AWS/, "AKIAABCDEFGHIJKLMNOP"],
	[/Google/, `AIza${r(35)}`],
	[/JWT/, `eyJ${r(20)}.eyJ${r(20)}.${r(30)}`],
	[/private key/, `-----BEGIN PGP PRIVATE KEY BLOCK-----\nVersion: GnuPG v2\n\n${r(64)}`],
	[/private key/, `-----BEGIN OPENSSH PRIVATE KEY-----\n${r(70)}\n-----END`],
	[/private key/, `-----BEGIN PRIVATE KEY-----\\n${r(64)}\\n`],
	[/value of PGPASSWORD/, "LongEnoughPassword1", { PGPASSWORD: "LongEnoughPassword1" }],
	[/value of DATABASE_URL/, PW, { DATABASE_URL: `postgres://app:${PW}@db/app` }],
	[/value of DEPLOY_TOKEN/, "s3cr3t-value-of-deploy", { DEPLOY_TOKEN: "s3cr3t-value-of-deploy" }],
	// A placeholder in front does not hide the real one behind it.
	[/GitHub/, `ghp_${r(36)}`, {}, `ghp_${"x".repeat(36)} or `],
];

test("a credential is refused by the rule it matched, and never repeated (TWR-F008)", async () => {
	for (const [rule, secret, env, before = "see "] of SECRETS) {
		const message = await refusal(`${before}${secret} here`, env);
		assert.ok(message, `passed: ${secret.slice(0, 24)}`);
		assert.match(message, /looks like a secret/);
		assert.match(message, rule);
		assert.ok(!message.includes(secret) && !message.includes(PW), message);
	}
});

test("ordinary text about keys, ids and hashes passes (TWR-F008)", async () => {
	const fine: [string, NodeJS.ProcessEnv?][] = [
		["Reject a file that starts -----BEGIN PRIVATE KEY----- and say why the parser does not read it"],
		["`-----BEGIN PRIVATE KEY-----`"],
		[`use ghp_${"x".repeat(36)} as the placeholder`],
		["AKIAIOSFODNN7EXAMPLE is AWS's own example"],
		["postgres://user:password@localhost/db, postgres://$USER:$PGPASSWORD@db/app, https://oauth2:<token>@gitlab.com/x.git"],
		["https://x-access-token:${{ secrets.GITHUB_TOKEN }}@github.com/a/b"],
		["http://localhost:3000/a@b http://localhost:3000?mail=a@b.c ssh://git@host:22/x git@github.com:a/b.git"],
		["Send Authorization: Bearer <token>, or the bearer token-authentication-by-default flow"],
		["Authorization: Bearer $GITHUB_TOKEN"],
		["GH_TOKEN=$CI_JOB_TOKEN NPM_TOKEN=${NPM_TOKEN} API_TOKEN=<your-token-1> DB_PASSWORD=******** SECRET_KEY=process.env.KEY2"],
		["OPENAI_MAX_TOKENS=4096 TOKEN_TTL=3600s PASSWORD_MIN_LENGTH=12 SECRET_BACKEND=1password-connect SSH_KEY_PATH=/etc/a1/b2"],
		["STRIPE_PUBLISHABLE_KEY=pk_live_abcdef123456"],
		["const API_TOKEN = readToken2(env)"],
		[`${hex(40)} ${hex(64)} 277f24c3-e1e3-48e5-b6ad-839d3630fd7f sha512-${r(86)}== https://github.com/a/b/commit/${hex(40)}`],
		["-----BEGIN CERTIFICATE----- -----BEGIN PUBLIC KEY-----"],
		["pattern gh[pousr]_[A-Za-z0-9]{36,}"],
		["set safe.directory in CI", { GIT_CONFIG_KEY_0: "safe.directory" }],
		["pk_live_abcdef123456 in the client", { NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_abcdef123456" }],
		["stored in 1password-connect", { SECRET_BACKEND: "1password-connect" }],
	];
	for (const [text, env] of fine) assert.equal(await refusal(text, env), undefined, text);
});

test("the checks stay fast on a long text", async () => {
	const started = performance.now();
	for (const text of ["a.".repeat(120_000), "a://".repeat(60_000), "\r".repeat(240_000), "> ".repeat(120_000), "-----BEGIN PRIVATE KEY-----\n".repeat(9_000), "A_".repeat(120_000), "the boss ".repeat(25_000), "老闆有".repeat(80_000)]) await refusal(text);
	assert.ok(performance.now() - started < 3000, `${performance.now() - started} ms`);
});

const FENCED = (open: string, close = open.trim().slice(0, 3)) => `Done.\n\n${open}\nticket: SKALD-42\n${close}\n`;

test("a handoff or declaration block is refused however its fence is written (TWR-F001)", async () => {
	for (const open of [
		"```toon ttt-handoff", "```toon ttt-declaration", "```toon  \t ttt-handoff  ", "   ```toon ttt-handoff", "\t```toon ttt-declaration",
		"~~~toon ttt-handoff", "````toon ttt-handoff", "```TOON TTT-Handoff", "``` toon ttt-declaration", "> ```toon ttt-handoff", "- ```toon ttt-handoff", "1. ~~~ toon ttt-declaration",
	]) {
		for (const text of [FENCED(open), FENCED(open).replaceAll("\n", "\r\n")]) {
			assert.match(await refusal(text) ?? "", /action=(handoff|declare).*nothing posted/i, open);
		}
	}
	for (const text of ["The ```toon ttt-handoff fence is trusted only when signed.", "```toon\nticket: 1\n```", "ttt-handoff blocks"]) assert.equal(await refusal(text), undefined, text);
});

test("the nickname is refused where it means our boss, not a game's boss or a role (TWR-F008)", async () => {
	for (const text of [
		"等老闆確認", "已請老闆看一下", "老闆說可以", "老闆已經核准", "依老闆的決定改成藍色", "由老闆拍板", "老闆，請看這張", "問老闆", "老闆", "risk; 老闆",
		"ask THE BOSS.", "the boss approved", "As requested by the boss", "Merge after the boss reads the preview", "waiting for the boss", "the boss's decision", "The boss has already confirmed it", "x; the boss",
	]) {
		const message = await refusal(text);
		assert.match(message ?? "", /tracker display name.*"wayne930242".*nothing posted/, text);
	}
	for (const text of [
		"The boss drops below 0 HP", "The boss fight ends early when the boss drops below 0 HP", "Boss room door", "老闆 NPC 對話", "bosses", "bossy",
		"Players wait for the boss fight", "hit by the boss", "the boss readies an attack", "老闆血量低於 0 時結束", "打倒老闆後掉寶", "模具廠老闆的報價頁",
	]) assert.equal(await refusal(text), undefined, text);
});

test("a secret under a lower-case or header name is refused (R2-F003)", async () => {
	for (const secret of [
		"password: Hunter2-Hunter2", "密碼:Hunter2-Hunter2", "密碼：Hunter2-Hunter2", `api_key = ${hex(32)}`, `"client_secret": "${hex(32)}"`,
		`aws_secret_access_key = ${r(40)}`, `X-Api-Key: ${hex(32)}`, "db_password=hunter2hunter2", `apiKey: '${hex(32)}'`, `TOKEN=${hex(40)}`,
		`API key: ${hex(32)}`, `access key = ${r(20)}`, `Access Key: "${r(40)}"`, "password: ~Hunter2-Hunter2", "token: MP-12345-Hunter2",
	]) {
		const message = await refusal(`Setup:\n${secret}\nthen run it`);
		assert.match(message ?? "", /looks like a secret \(rule: /, secret);
		assert.ok(!message!.includes("unter2") && !message!.includes(hex(32)), message);
	}
	for (const text of [
		"password: at least 12 characters", "token: string", "The password: field is required", "secret: see 1password-vault", "token: abc123",
		"password: process.env.DB_PASSWORD2", "token=${CI_TOKEN_2}", "token: <your-token-1>", "secret: /run/secrets/db1", "token: https://docs.example/v2", "access_key: AWS_ACCESS_KEY_2",
		"max_tokens: 4096tokens", "token: 2026-12-28T10:00", "tokenizer: cl100k_base",
		"token: MP-12345", "secret: SKALD-42001, as agreed", "password: ~/.config/app/db1", "api key: ~/keys/linear2", "access key: rotate every 90 days",
	]) assert.equal(await refusal(text), undefined, text);
});

test("a secret reference and a URL whose password is its user name pass (R2-F006)", async () => {
	for (const text of [
		"postgres://postgres:postgres@localhost:5432/db", "S3_ACCESS_KEY=op://vault/item1/key", 'DB_PASSWORD="op://dev/db1/password"', "password: op://dev/db1/password",
	]) assert.equal(await refusal(text), undefined, text);
	for (const secret of ["postgres://postgres:postgres1@localhost/db", "postgres://post:postgres@localhost/db", "redis://:pw12@localhost"]) {
		assert.match(await refusal(secret) ?? "", /URL with a password/, secret);
	}
});

test("the boss of a character's or a customer's line passes; ours does not (R2-F006)", async () => {
	for (const text of ["NPC 老闆說：歡迎光臨", "NPC老闆問玩家要什麼", "客戶的老闆要求匯出報表"]) assert.equal(await refusal(text), undefined, text);
	for (const text of ["老闆說先上線", "OK 老闆已核准", "目的：老闆要求匯出"]) assert.match(await refusal(text) ?? "", /display name/, text);
});
