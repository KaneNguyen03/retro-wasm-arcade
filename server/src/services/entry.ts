import { WorkerEntrypoint } from "cloudflare:workers";
import type { Env } from "../index";
import { HttpError, json, jsonBody } from "../shared/http";
import { open, result, revoked, seats } from "./calls";

const GAME = "bomb_factory";

/**
 * The platform's door for the bomb arena's rooms (docs/game-services.md,
 * "The calls"): reached only through a service binding that names this
 * class, never from the internet. A POST whose path is the call (`/open`,
 * `/seats`, `/result`, `/revoked`) and whose body is the call's JSON,
 * answered with the contract's JSON. The game is this class's own, never
 * the caller's word, and `open` and `result` get the platform's own clock.
 */
export class ArenaCalls extends WorkerEntrypoint<Env> {
  async fetch(req: Request): Promise<Response> {
    const call = new URL(req.url).pathname;
    if (req.method !== "POST" || !["/open", "/seats", "/result", "/revoked"].includes(call)) return json({ error: "not_found" }, 404);
    const body = await jsonBody(req).catch((e: unknown) => {
      if (e instanceof HttpError) return null;
      throw e;
    });
    if (!body) return json({ answer: "bad_request" }, 400);
    if (call === "/open") return json(await open(this.env, GAME, body, Date.now()));
    if (call === "/result") return json(await result(this.env, GAME, body, Date.now()));
    return json(await (call === "/seats" ? seats : revoked)(this.env, GAME, body));
  }
}
