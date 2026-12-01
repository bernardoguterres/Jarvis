import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ apiIsCrossOrigin: vi.fn(), saveExport: vi.fn() }));
vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), ...api }));

import ExportDownloadLink from "./ExportDownloadLink";

describe("ExportDownloadLink", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is a plain link when the API shares the page's origin", () => {
    api.apiIsCrossOrigin.mockReturnValue(false);
    render(<ExportDownloadLink filename="jarvis-export.zip" />);
    const link = screen.getByRole("link", { name: "Download" });
    expect(link.getAttribute("href")).toContain("/api/exports/jarvis-export.zip/download");
    fireEvent.click(link);
    expect(api.saveExport).not.toHaveBeenCalled();
  });

  it("downloads with the API token when the API is on another origin", () => {
    api.apiIsCrossOrigin.mockReturnValue(true);
    api.saveExport.mockResolvedValue(undefined);
    render(<ExportDownloadLink filename="jarvis-export.zip" />);
    fireEvent.click(screen.getByRole("link", { name: "Download" }));
    expect(api.saveExport).toHaveBeenCalledWith("jarvis-export.zip");
  });
});
