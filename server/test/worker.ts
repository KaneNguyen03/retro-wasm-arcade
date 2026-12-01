import { CardTable as RealTable } from "../src/tables/table";
import { NOW } from "./helpers";

export { default } from "../src/index";
export { TableLobby } from "../src/tables/lobby";

/**
 * The card table as the tests run it (vitest.config.ts `main`): its clock
 * starts at the tests' `NOW` whatever the real date, so the table and the
 * Worker calls made at `NOW` agree on the day, the week and account ages.
 */
export class CardTable extends RealTable {
  clockSkew = NOW - Date.now();
}
