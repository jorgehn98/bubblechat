import { describe, expect, it } from "vitest";

import { createTurns } from "./_intake";

describe("createTurns", () => {
  it("lets `max` take a turn at once, makes the others wait in the order they came and hands a freed place to the next", async () => {
    const turns = createTurns(2);
    const order: string[] = [];
    const take = async (name: string) => {
      const release = await turns.take();
      order.push(name);
      return release;
    };
    const [releaseA, releaseB] = await Promise.all([take("a"), take("b")]);
    const waitingC = take("c");
    const waitingD = take("d");
    await Promise.resolve();
    expect(order).toEqual(["a", "b"]);

    releaseA();
    const releaseC = await waitingC;
    expect(order).toEqual(["a", "b", "c"]);
    releaseB();
    const releaseD = await waitingD;
    expect(order).toEqual(["a", "b", "c", "d"]);

    // A second call to a release must not hand its place over again.
    releaseA();
    const waitingE = take("e");
    const waitingF = take("f");
    await Promise.resolve();
    expect(order).toEqual(["a", "b", "c", "d"]);
    releaseC();
    releaseD();
    (await waitingE)();
    (await waitingF)();
    expect(order).toEqual(["a", "b", "c", "d", "e", "f"]);
  });
});
