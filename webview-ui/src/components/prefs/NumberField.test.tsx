import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NumberField, REPEAT_DELAY_MS, REPEAT_INTERVAL_MS } from "./NumberField";

// Draft semantics are covered in SettingsPanel.test.tsx.

// jsdom has no PointerEvent: without one, fireEvent.pointerDown drops `button` and `shiftKey`.
if (typeof PointerEvent === "undefined") {
  Object.defineProperty(globalThis, "PointerEvent", { value: class extends MouseEvent {} });
}

const round = (raw: string) => Math.round(Number(raw));

function Field({
  onCommit,
  start = 10,
  min = 0,
  max = 100,
  step = 1,
}: {
  onCommit: (n: number) => void;
  start?: number;
  min?: number;
  max?: number;
  step?: number;
}) {
  const [v, setV] = useState(start);
  return (
    <NumberField
      label="Size"
      unit="pt"
      value={v}
      min={min}
      max={max}
      step={step}
      normalize={(raw) => Math.min(max, Math.max(min, round(raw)))}
      onCommit={(n) => {
        onCommit(n);
        setV(n);
      }}
    />
  );
}

const input = () => screen.getByLabelText("Size") as HTMLInputElement;
const up = () => screen.getByLabelText("Increase Size") as HTMLButtonElement;
const down = () => screen.getByLabelText("Decrease Size") as HTMLButtonElement;

describe("NumberField: the chevrons", () => {
  it("a click steps by `step` and commits at once", async () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} step={5} />);
    await userEvent.click(up());
    expect(onCommit).toHaveBeenLastCalledWith(15);
    expect(input().value).toBe("15");
    await userEvent.click(down());
    await userEvent.click(down());
    expect(onCommit).toHaveBeenLastCalledWith(5);
    expect(onCommit).toHaveBeenCalledTimes(3);
  });

  it("Shift steps ten at a time", () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} start={50} />);
    fireEvent.pointerDown(up(), { shiftKey: true });
    fireEvent.pointerUp(up());
    expect(onCommit).toHaveBeenLastCalledWith(60);
  });

  it("clamps to max", async () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} start={95} step={10} />);
    await userEvent.click(up());
    expect(onCommit).toHaveBeenLastCalledWith(100);
    expect(input().value).toBe("100");
  });

  it("clamps to min", async () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} start={4} step={10} />);
    await userEvent.click(down());
    expect(onCommit).toHaveBeenLastCalledWith(0);
  });

  it("a chevron is disabled at its bound, and a press there changes nothing (negative)", async () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} start={100} />);
    expect(up().disabled).toBe(true);
    expect(down().disabled).toBe(false);
    await userEvent.click(up());
    fireEvent.pointerDown(up());
    expect(onCommit).not.toHaveBeenCalled();
    await userEvent.click(down());
    expect(up().disabled).toBe(false);
  });

  it("the lower chevron is disabled at min", () => {
    render(<Field onCommit={vi.fn()} start={0} />);
    expect(down().disabled).toBe(true);
    expect(up().disabled).toBe(false);
  });

  it("a right-button press does not step (negative)", () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} />);
    fireEvent.pointerDown(up(), { button: 2 });
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("there is no native number input", () => {
    render(<Field onCommit={vi.fn()} />);
    expect(input().type).toBe("text");
    expect(input().getAttribute("role")).toBe("spinbutton");
  });
});

describe("NumberField: hold to repeat", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("repeats after the delay, once per interval, and release stops it", () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} />);
    fireEvent.pointerDown(up());
    expect(onCommit).toHaveBeenCalledTimes(1);
    act(() => void vi.advanceTimersByTime(REPEAT_DELAY_MS - 1));
    expect(onCommit).toHaveBeenCalledTimes(1); // not before the delay
    act(() => void vi.advanceTimersByTime(1 + REPEAT_INTERVAL_MS * 3));
    expect(onCommit).toHaveBeenCalledTimes(4);
    expect(input().value).toBe("14");
    fireEvent.pointerUp(up());
    act(() => void vi.advanceTimersByTime(5000));
    expect(onCommit).toHaveBeenCalledTimes(4); // released: nothing more
  });

  it("a release before the delay is a single step", () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} />);
    fireEvent.pointerDown(up());
    act(() => void vi.advanceTimersByTime(REPEAT_DELAY_MS - 10));
    fireEvent.pointerUp(up());
    act(() => void vi.advanceTimersByTime(5000));
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("the repeat stops by itself at the bound", () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} start={97} />);
    fireEvent.pointerDown(up());
    act(() => void vi.advanceTimersByTime(REPEAT_DELAY_MS + REPEAT_INTERVAL_MS * 20));
    expect(onCommit.mock.calls.map((c) => c[0])).toEqual([98, 99, 100]);
    expect(up().disabled).toBe(true);
  });

  it("unmounting while held stops the repeat (negative)", () => {
    const onCommit = vi.fn();
    const { unmount } = render(<Field onCommit={onCommit} />);
    fireEvent.pointerDown(up());
    unmount();
    act(() => void vi.advanceTimersByTime(5000));
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});

describe("NumberField: the keyboard", () => {
  it("ArrowUp / ArrowDown step and commit at once", async () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} />);
    await userEvent.click(input());
    await userEvent.keyboard("{ArrowUp}{ArrowUp}{ArrowDown}");
    expect(onCommit.mock.calls.map((c) => c[0])).toEqual([11, 12, 11]);
  });

  it("Shift+ArrowUp steps ten steps", async () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} step={2} />);
    await userEvent.click(input());
    await userEvent.keyboard("{Shift>}{ArrowUp}{/Shift}");
    expect(onCommit).toHaveBeenLastCalledWith(30);
  });

  it("arrows clamp, and at a bound send nothing (negative)", async () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} start={98} />);
    await userEvent.click(input());
    await userEvent.keyboard("{Shift>}{ArrowUp}{/Shift}");
    expect(onCommit).toHaveBeenLastCalledWith(100);
    await userEvent.keyboard("{ArrowUp}");
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("an arrow steps from a typed draft and the draft is gone", async () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} />);
    await userEvent.clear(input());
    await userEvent.type(input(), "40{ArrowUp}");
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(41);
    expect(input().value).toBe("41");
  });

  it("an arrow on a garbage draft steps from the stored value (negative)", async () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} />);
    await userEvent.clear(input());
    await userEvent.type(input(), "abc{ArrowUp}");
    expect(onCommit).toHaveBeenCalledWith(11);
  });
});

describe("NumberField: a step commits, typing does not", () => {
  it("typing sends nothing until blur; a step sends at once", async () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} />);
    await userEvent.clear(input());
    await userEvent.type(input(), "55");
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.blur(input());
    expect(onCommit).toHaveBeenCalledWith(55);
    onCommit.mockClear();
    await userEvent.click(up());
    expect(onCommit).toHaveBeenCalledWith(56);
  });

  it("a blank or garbage draft reverts on blur and sends nothing", async () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} />);
    await userEvent.clear(input());
    fireEvent.blur(input());
    expect(input().value).toBe("10");
    fireEvent.change(input(), { target: { value: "x1" } });
    fireEvent.blur(input());
    expect(input().value).toBe("10");
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("shows the unit after the value", () => {
    render(<Field onCommit={vi.fn()} />);
    expect(screen.getByText("pt")).toBeTruthy();
  });
});

describe("NumberField: Escape", () => {
  function inDialog(onDialogKey: (e: KeyboardEvent) => void) {
    render(
      <div onKeyDown={(e) => onDialogKey(e.nativeEvent)}>
        <Field onCommit={vi.fn()} />
      </div>,
    );
  }

  it("with a draft: drops it and does not propagate", async () => {
    const seen = vi.fn();
    inDialog(seen);
    await userEvent.clear(input());
    await userEvent.type(input(), "77");
    seen.mockClear(); // the typed keys bubble; only Escape matters
    await userEvent.keyboard("{Escape}");
    expect(input().value).toBe("10");
    expect(seen).not.toHaveBeenCalled();
  });

  it("without a draft: propagates (a dialog's Cancel gets it)", async () => {
    const seen = vi.fn();
    inDialog(seen);
    await userEvent.click(input());
    await userEvent.keyboard("{Escape}");
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen.mock.calls[0][0].key).toBe("Escape");
  });

  it("after the draft is dropped, the next Escape propagates", async () => {
    const seen = vi.fn();
    inDialog(seen);
    await userEvent.type(input(), "1{Escape}");
    seen.mockClear();
    await userEvent.keyboard("{Escape}");
    expect(seen).toHaveBeenCalledTimes(1);
  });
});
