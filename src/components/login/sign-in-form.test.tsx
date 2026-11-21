import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SignInForm } from "@/components/login/sign-in-form";
import { demoAccounts } from "@/lib/session";

const accounts = demoAccounts({ doctor: "doc-pass", frontdesk: "desk-pass" });

afterEach(() => vi.restoreAllMocks());

describe("SignInForm (spec 08b)", () => {
  it("is one standard form that password managers understand", () => {
    render(<SignInForm demoAccounts={null} onSignedIn={vi.fn()} />);
    expect(screen.getAllByRole("form")).toHaveLength(1);
    expect(screen.getByLabelText("Username")).toHaveAttribute("autocomplete", "username");
    expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
  });

  it("shows no demo box without demo mode", () => {
    render(<SignInForm demoAccounts={null} onSignedIn={vi.fn()} />);
    expect(screen.queryByText("Demo accounts")).not.toBeInTheDocument();
    expect(screen.queryByText(/doc-pass/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Use/ })).not.toBeInTheDocument();
  });

  it("lists the demo accounts in demo mode", () => {
    render(<SignInForm demoAccounts={accounts} onSignedIn={vi.fn()} />);
    expect(screen.getByText("Demo accounts")).toBeInTheDocument();
    expect(screen.getByText("anu / doc-pass")).toBeInTheDocument();
    expect(screen.getByText("sheikh / desk-pass")).toBeInTheDocument();
    expect(screen.getByText(/Dr\. Anu Darshini/)).toBeInTheDocument();
    expect(screen.getByText(/Mr\. Sheikh Rahman/)).toBeInTheDocument();
  });

  it("Use fills both fields and focuses Sign in without submitting", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const onSignedIn = vi.fn();
    render(<SignInForm demoAccounts={accounts} onSignedIn={onSignedIn} />);
    fireEvent.click(screen.getByRole("button", { name: "Use Mr. Sheikh Rahman's account" }));
    expect(screen.getByLabelText("Username")).toHaveValue("sheikh");
    expect(screen.getByLabelText("Password")).toHaveValue("desk-pass");
    const submit = screen.getByRole("button", { name: "Sign in" });
    expect(submit).toBeEnabled();
    expect(submit).toHaveFocus();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(onSignedIn).not.toHaveBeenCalled();
  });

  it("posts username and password and shows the one failure message", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ error: "Wrong username or password" }), { status: 401 }),
      );
    render(<SignInForm demoAccounts={null} onSignedIn={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "nobody" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong username or password.");
    const init = fetchSpy.mock.calls[0]![1]!;
    expect(JSON.parse(init.body as string)).toEqual({ username: "nobody", password: "x" });
  });
});
