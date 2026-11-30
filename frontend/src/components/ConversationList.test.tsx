import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation } from "../api";

const api = vi.hoisted(() => ({
  renameConversation: vi.fn(),
  archiveConversation: vi.fn(),
  unarchiveConversation: vi.fn(),
  permanentlyDeleteConversation: vi.fn(),
}));
vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), ...api }));

import ConversationList from "./ConversationList";

function conv(id: string, title: string, archived = false): Conversation {
  return { id, domain_id: null, title, created_at: "2026-11-30T10:00:00", updated_at: "2026-11-30T10:00:00", archived_at: archived ? "2026-11-30T11:00:00" : null };
}

function setup(selectedId: string | null = "a") {
  const props = { onSelect: vi.fn(), onUpdated: vi.fn(), onRemoved: vi.fn() };
  render(
    <ConversationList
      conversations={[conv("a", "Trip ideas"), conv("b", "Budget"), conv("c", "Data check", true)]}
      selectedId={selectedId}
      emptyText="None yet."
      {...props}
    />,
  );
  return props;
}

describe("ConversationList", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows rename and archive only for the open conversation, and archived ones separately", () => {
    setup("a");
    expect(screen.getByRole("button", { name: "Rename Trip ideas" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Rename Budget" })).toBeNull();
    expect(screen.getByText("Archived (1)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Data check" })).toBeNull();
  });

  it("renames a conversation", async () => {
    api.renameConversation.mockResolvedValue(conv("a", "Lisbon trip"));
    const props = setup("a");
    fireEvent.click(screen.getByRole("button", { name: "Rename Trip ideas" }));
    fireEvent.change(screen.getByRole("textbox", { name: "New name for Trip ideas" }), { target: { value: " Lisbon trip " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(props.onUpdated).toHaveBeenCalledWith(conv("a", "Lisbon trip")));
    expect(api.renameConversation).toHaveBeenCalledWith("a", "Lisbon trip");
  });

  it("archiving the open conversation closes it", async () => {
    api.archiveConversation.mockResolvedValue(conv("a", "Trip ideas", true));
    const props = setup("a");
    fireEvent.click(screen.getByRole("button", { name: "Archive Trip ideas" }));
    await waitFor(() => expect(props.onUpdated).toHaveBeenCalled());
    expect(props.onSelect).toHaveBeenCalledWith(null);
  });

  it("restores and deletes archived conversations, delete only after typing the word", async () => {
    api.unarchiveConversation.mockResolvedValue(conv("c", "Data check"));
    api.permanentlyDeleteConversation.mockResolvedValue(undefined);
    const props = setup(null);
    fireEvent.click(screen.getByRole("button", { name: "Restore Data check" }));
    await waitFor(() => expect(props.onUpdated).toHaveBeenCalledWith(conv("c", "Data check")));

    fireEvent.click(screen.getByRole("button", { name: "Delete Data check permanently" }));
    const confirm = screen.getByRole("button", { name: "Confirm permanent deletion" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: /Type delete to confirm/ }), { target: { value: "DELETE" } });
    fireEvent.click(confirm);
    await waitFor(() => expect(props.onRemoved).toHaveBeenCalledWith("c"));
    expect(api.permanentlyDeleteConversation).toHaveBeenCalledWith("c", "DELETE");
  });

  it("shows the server's reason when an action fails", async () => {
    const { ApiError } = await import("../api");
    api.archiveConversation.mockRejectedValue(new ApiError(409, "A reply is still being generated in this conversation."));
    setup("a");
    fireEvent.click(screen.getByRole("button", { name: "Archive Trip ideas" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("still being generated");
  });
});
