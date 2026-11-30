import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StructuredRecord } from "../api";

const api = vi.hoisted(() => ({
  archiveStructuredRecord: vi.fn(),
  unarchiveStructuredRecord: vi.fn(),
  editStructuredRecord: vi.fn(),
  getStructuredRecordHistory: vi.fn(),
  permanentlyDeleteStructuredRecord: vi.fn(),
}));
vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), ...api }));

import StructuredRecordItem from "./StructuredRecordItem";

function makeRecord(overrides: Partial<StructuredRecord> = {}): StructuredRecord {
  return {
    id: "rec-1",
    domain_id: "life-id",
    record_type: "life_task",
    occurred_at: "2026-11-30T10:00:00",
    payload: { record_type: "life_task", title: "Pay rent" },
    sensitivity: "normal",
    created_at: "2026-11-30T10:00:00",
    archived_at: null,
    ...overrides,
  };
}

describe("StructuredRecordItem", () => {
  beforeEach(() => vi.clearAllMocks());

  it("edits the details without sending the record type, then refreshes", async () => {
    api.editStructuredRecord.mockResolvedValue(makeRecord());
    const onChanged = vi.fn();
    render(<StructuredRecordItem record={makeRecord()} onChanged={onChanged} />);
    fireEvent.click(screen.getByRole("button", { name: /^Edit life_task/ }));
    const box = screen.getByRole("textbox", { name: /Edit details/ }) as HTMLTextAreaElement;
    expect(JSON.parse(box.value)).toEqual({ title: "Pay rent" });
    fireEvent.change(box, { target: { value: '{"title": "Pay rent and bills"}' } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(api.editStructuredRecord).toHaveBeenCalledWith(
      "rec-1",
      expect.objectContaining({ payload: { title: "Pay rent and bills" }, occurred_at: "2026-11-30T10:00:00.000Z" }),
    );
  });

  it("shows invalid JSON as an error and saves nothing", async () => {
    render(<StructuredRecordItem record={makeRecord()} onChanged={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Edit life_task/ }));
    fireEvent.change(screen.getByRole("textbox", { name: /Edit details/ }), { target: { value: "{oops" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not valid JSON");
    expect(api.editStructuredRecord).not.toHaveBeenCalled();
  });

  it("offers delete only for an archived record, and only after typing the word", async () => {
    const { rerender } = render(<StructuredRecordItem record={makeRecord()} onChanged={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Delete permanently" })).toBeNull();

    api.permanentlyDeleteStructuredRecord.mockResolvedValue(undefined);
    const onChanged = vi.fn();
    rerender(<StructuredRecordItem record={makeRecord({ archived_at: "2026-11-30T11:00:00" })} onChanged={onChanged} />);
    expect(screen.getByRole("button", { name: /^Restore/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Edit/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    const confirm = screen.getByRole("button", { name: "Confirm permanent deletion" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: /Type delete to confirm/ }), { target: { value: "delete" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(api.permanentlyDeleteStructuredRecord).toHaveBeenCalledWith("rec-1", "delete");
  });

  it("lists earlier versions in the history", async () => {
    api.getStructuredRecordHistory.mockResolvedValue([
      { version_number: 1, occurred_at: "2026-11-29T10:00:00", payload: { record_type: "life_task", title: "Old" }, sensitivity: "normal", change_reason: null, replaced_at: "2026-11-30T12:00:00" },
    ]);
    render(<StructuredRecordItem record={makeRecord()} onChanged={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "History" }));
    expect(await screen.findByText(/v1, replaced/)).toHaveTextContent('{"title":"Old"}');
  });
});
