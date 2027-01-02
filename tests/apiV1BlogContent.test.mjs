import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import { memoryKV, sqliteD1, useRequestContext } from "./support/d1.mjs";

register(new URL("./support/platformLoader.mjs", import.meta.url));

const { DatabaseSync } = await import("node:sqlite").catch(() => ({}));
const skip = !DatabaseSync && "node:sqlite is not available on this runtime";
const { createPersonalAccessToken } = await import("../lib/api/v1/personalAccessTokens.js");
const { compressBlogContent, decompressBlogContent } = await import("../lib/compress.js");
const { PATCH } = await import("../app/api/v1/blogs/[id]/route.js");
const { POST } = await import("../app/api/v1/blogs/[id]/publish/route.js");

const blocks = (text) => [{ type: "paragraph", content: [{ type: "text", text }] }];
const unreadable = compressBlogContent(blocks("Keep me")).slice(0, -4);

async function draft(t, content) {
    const sqlite = new DatabaseSync(":memory:");
    const db = sqliteD1(sqlite);
    const context = useRequestContext({ DB: db, KV: memoryKV() });
    t.after(async () => {
        await context.settle();
        context.restore();
        sqlite.close();
    });
    sqlite.exec("PRAGMA foreign_keys = ON");
    for (const file of readdirSync("migrations").filter((name) => name.endsWith(".sql")).sort()) {
        sqlite.exec(readFileSync(`migrations/${file}`, "utf8"));
    }
    sqlite.exec("INSERT INTO users (id, email, username, display_name) VALUES ('u', 'u@example.com', 'writer', 'Writer')");
    sqlite.prepare(`
        INSERT INTO blogs (id, slug, slugid, author_id, published_as, status, title, content, excerpt, read_time_minutes, created_at, updated_at)
        VALUES ('b', 'draft', 'post', 'u', 'personal', 'draft', 'Original', ?, 'Custom excerpt', 7, 1, 1)
    `).run(content);
    const { token } = await createPersonalAccessToken(db, "u", {
        name: "Route test",
        scopes: ["lixblogs:blog:write", "lixblogs:blog:publish"],
    });
    function send(handler, body) {
        const publish = handler === POST;
        const request = new Request(`https://blogs.elixpo.com/api/v1/blogs/b${publish ? "/publish" : ""}`, {
            method: publish ? "POST" : "PATCH",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json",
                "If-Match": "*",
                "Idempotency-Key": "publish-draft",
            },
            body: JSON.stringify(body),
        });
        return handler(request, { params: Promise.resolve({ id: "b" }) });
    }
    return {
        send,
        versions: () => sqlite.prepare("SELECT content FROM blog_versions WHERE blog_id = 'b'").all(),
        row: () => sqlite.prepare("SELECT * FROM blogs WHERE id = 'b'").get(),
    };
}

for (const [kind, stored] of [
    ["unreadable", unreadable],
    ["readable legacy JSON", JSON.stringify(blocks("Keep me"))],
]) {
    test(`title-only PATCH preserves ${kind} content and its metadata`, { skip }, async (t) => {
        const { send, row, versions } = await draft(t, stored);
        const response = await send(PATCH, { title: "Renamed" });
        assert.equal(response.status, 200, await response.text());
        const updated = row();
        assert.equal(updated.title, "Renamed");
        assert.equal(updated.content, stored);
        assert.equal(updated.excerpt, "Custom excerpt");
        assert.equal(updated.read_time_minutes, 7);
        assert.equal(versions().length, 0);
    });
}

for (const [kind, content, excerpt, minutes] of [
    ["empty", [], "", 1],
    ["nonempty", blocks("New body"), "New body", 1],
]) {
    test(`PATCH accepts an explicit ${kind} replacement`, { skip }, async (t) => {
        const { send, row, versions } = await draft(t, compressBlogContent(blocks("Original body")));
        const response = await send(PATCH, { content });
        assert.equal(response.status, 200, await response.text());
        const updated = row();
        assert.deepEqual(decompressBlogContent(updated.content), content);
        assert.equal(updated.excerpt, excerpt);
        assert.equal(updated.read_time_minutes, minutes);
        assert.deepEqual(versions().map((v) => v.content), [updated.content]);
    });
}

for (const [stored, status, code] of [
    [unreadable, 409, "content_unreadable"],
    [compressBlogContent([]), 400, "content_too_short"],
]) {
    test(`publish reports ${code} without modifying the draft`, { skip }, async (t) => {
        const { send, row } = await draft(t, stored);
        const before = row();
        const response = await send(POST, {});
        assert.equal((await response.json()).error.code, code);
        assert.equal(response.status, status);
        assert.deepEqual(row(), before);
    });
}
