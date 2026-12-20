import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { useConnectionResource } from "./BotConnectionsResource";

it("keeps setup open after a rejected write and reconciles with a read before retry", async () => {
  const root = createRoot(document.createElement("div"));
  const read = vi.fn(async () => ({ revision: 1 }));
  const write = vi
    .fn(async () => ({ revision: 2 }))
    .mockRejectedValueOnce(new Error("Write unconfirmed"));
  let resource!: ReturnType<typeof useConnectionResource<{ revision: number }>>;
  function Setup() {
    resource = useConnectionResource(read);
    return null;
  }
  try {
    await act(async () => root.render(<Setup />));
    const submit = resource.save;
    await act(async () => {
      expect(await submit(write)).toMatchObject({ ok: false, error: expect.any(Error) });
    });
    expect(resource.failure?.writing).toBe(true);
    await act(async () => {
      expect((await submit(write)).ok).toBe(false);
    });
    expect(write).toHaveBeenCalledTimes(1);
    await act(async () => resource.reload());
    expect(read).toHaveBeenCalledTimes(2);
    expect(resource.failure).toBeNull();
    await act(async () => {
      expect((await resource.save(write)).ok).toBe(true);
    });
    expect(resource.value?.revision).toBe(2);
  } finally {
    await act(async () => root.unmount());
  }
});
