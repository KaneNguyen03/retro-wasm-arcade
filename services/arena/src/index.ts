export { ArenaRoom } from "./room";

export default {
  fetch(): Response {
    return new Response(null, { status: 404 });
  },
};
