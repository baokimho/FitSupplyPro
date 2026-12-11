// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { ApiClient } from "./api";
import { backend, customer } from "./test-backend";

beforeEach(() => { window.sessionStorage.clear(); vi.spyOn(window, "scrollTo").mockImplementation(() => undefined); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("confirms registration before returning to the bag without an empty merge", async () => {
  const server = backend(); window.history.replaceState({}, "", "/register?next=%2Fbag");
  const user = userEvent.setup(); render(<App client={new ApiClient(server.fetcher)} />);
  await user.type(screen.getByLabelText("Full name"), "Kim Ho");
  await user.type(screen.getByLabelText("Email address"), "kim@example.com");
  await user.type(screen.getByLabelText("Password"), "long-enough-password");
  await user.click(screen.getByRole("button", { name: "Create account" }));
  expect(await screen.findByRole("heading", { name: "Account created successfully" })).toBeTruthy();
  expect(window.location.pathname).toBe("/register");
  expect(server.calls.find((call) => call.path === "/auth/register")?.body).toEqual({ name: "Kim Ho", email: "kim@example.com", password: "long-enough-password" });
  await user.click(screen.getByRole("button", { name: "Continue" }));
  expect(await screen.findByRole("heading", { name: "Your bag." })).toBeTruthy();
  expect(server.calls.some((call) => call.path === "/cart/merge")).toBe(false);
});

it("signs out without retaining cart contents or showing private pages through navigation", async () => {
  const server = backend(); const client = new ApiClient(server.fetcher);
  await client.authenticate("login", { email: customer.email, password: "password" });
  await client.request("/cart/items", { method: "POST", body: { productId: "product-1", quantity: 2 } });
  window.history.replaceState({}, "", "/bag"); const user = userEvent.setup(); render(<App client={client} />);
  await screen.findByLabelText("Hex Dumbbell Pair quantity");
  await user.click(screen.getByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(window.location.pathname).toBe("/"));
  expect(window.sessionStorage.getItem("fitsupply.refresh")).toBeNull();
  expect(screen.queryByLabelText("Hex Dumbbell Pair quantity")).toBeNull();
  await user.click(screen.getByRole("link", { name: "Open bag" }));
  expect(await screen.findByRole("heading", { name: "A fresh start." })).toBeTruthy();
  expect(screen.queryByLabelText("Hex Dumbbell Pair quantity")).toBeNull();
});
