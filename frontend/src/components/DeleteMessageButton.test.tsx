import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Message } from "../api";

const api = vi.hoisted(() => ({ deleteMessage: vi.fn() }));
vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), ...api }));

import DeleteMessageButton from "./DeleteMessageButton";

const userMessage = { id: "m1", conversation_id: "c1", role: "user", content: "hi", created_at: "2026-12-01T10:00:00" } as unknown as Message;

describe("DeleteMessageButton", () => {
  beforeEach(() => vi.clearAllMocks());

  it("asks before deleting and reports every removed id", async () => {
    api.deleteMessage.mockResolvedValue(["m1", "m2"]);
    const onDeleted = vi.fn();
    render(<DeleteMessageButton conversationId="c1" message={userMessage} onDeleted={onDeleted} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(api.deleteMessage).not.toHaveBeenCalled();
    expect(screen.getByText(/and Jarvis's reply/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete for good" }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalledWith(["m1", "m2"]));
    expect(api.deleteMessage).toHaveBeenCalledWith("c1", "m1");
  });

  it("cancel leaves the message alone", () => {
    render(<DeleteMessageButton conversationId="c1" message={userMessage} onDeleted={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(api.deleteMessage).not.toHaveBeenCalled();
  });

  it("shows the server's reason on failure", async () => {
    const { ApiError } = await import("../api");
    api.deleteMessage.mockRejectedValue(new ApiError(409, "A reply to this message is still being generated."));
    render(<DeleteMessageButton conversationId="c1" message={userMessage} onDeleted={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete for good" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("still being generated");
  });
});
