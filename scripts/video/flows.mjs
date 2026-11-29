// The help videos as data (spec 11). Each flow has an unrecorded `setup` and recorded `steps`.
// A step performs one visible action, waits for its result on screen, then holds for at least
// `hold` ms; the recorder also holds until the step's voice line fits (words ÷ 2.6 per second).
// `line` is the voice-over line, verbatim from spec 11 Appendix A; it becomes one SRT cue.
// Selectors go by accessible name or visible text, as a person finds things.
//
// `ui` is the recorder's driver (lib/page.mjs Page, plus signIn, followNewTab, laneHas, ctx).

const DESK = "desk";
const DOCTOR = "doctor";
const ELISEO = /^Eliseo (Laverne )?Nader$/;

/** Open the patient's page from their card on the queue, as staff do. */
async function openFromQueue(ui, name) {
  await ui.click({ role: "link", name });
  await ui.waitFor("location.pathname.startsWith('/patient/')", { what: `${name}'s page` });
  await ui.waitForEl({ role: "heading", name, exact: true });
  await ui.networkIdle();
  await ui.settle({ ms: 500 });
}

export const FLOWS = [
  {
    id: "01-desk-day",
    title: "The front desk's day",
    role: DESK,
    poster: "vitals typed",
    // Flow 1 records the sign-in itself.
    setup: async (ui) => {
      await ui.s.send("Network.clearBrowserCookies"); // signed out, as at the start of a day
      await ui.goto("/login");
      await ui.waitForEl({ role: "button", name: "Use Mr. Sheikh Rahman's account" });
      await ui.settle();
    },
    steps: [
      {
        key: "login",
        line: "Mr. Rahman at the front desk signs in.",
        hold: 300,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Use Mr. Sheikh Rahman's account" });
          await ui.click({ role: "button", name: "Sign in", exact: true });
          await ui.waitFor("location.pathname === '/'", { what: "the queue" });
          await ui.waitForEl({ role: "button", name: "Record vitals for V. Joseph" });
          await ui.networkIdle();
        },
      },
      {
        key: "queue",
        line: "The queue shows the whole day in lanes — booked, waiting for vitals, ready for the doctor.",
        hold: 600,
        run: async (ui) => {
          await ui.hover({ role: "heading", name: /^Booked/ });
          await ui.pause(500);
          await ui.hover({ role: "heading", name: /^Waiting for vitals/ });
          await ui.pause(500);
          await ui.hover({ role: "heading", name: /^Ready for doctor/ });
        },
      },
      {
        key: "check in",
        line: "Mrs. Maragatham has arrived. One tap checks her in.",
        hold: 900,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Check in M. Maragatham" });
          await ui.waitForEl({ role: "button", name: "Record vitals for M. Maragatham" });
          await ui.laneHas("Waiting for vitals", "M. Maragatham");
        },
      },
      {
        key: "vitals typed",
        line: "Mr. Joseph's vitals go in at the desk. Anything out of range is flagged as you type, and BMI uses Asian cut-offs.",
        hold: 1500,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Record vitals for V. Joseph" });
          await ui.waitForEl({ role: "textbox", name: "Systolic", within: "@dialog" });
          await ui.settle();
          const fields = [
            ["Systolic", "138"],
            ["Diastolic", "86"],
            ["Heart rate", "96"],
            ["Respiratory rate", "22"],
            ["Temperature", "99.1"],
            ["SpO₂", "93"],
            ["Weight", "64"],
          ];
          for (const [name, value] of fields) {
            await ui.fill({ role: "textbox", name, within: "@dialog" }, value);
          }
          await ui.waitText("High — above 129 mmHg");
          await ui.waitText("Low — below 95 %");
          await ui.waitText("Asian cut-offs");
        },
      },
      {
        key: "saved",
        line: "Save, and he's ready for the doctor.",
        hold: 1200,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Save and send to doctor", within: "@dialog" });
          await ui.waitGone("Save and send to doctor");
          await ui.laneHas("Ready for doctor", "V. Joseph");
        },
      },
    ],
  },

  {
    id: "02-follow-up-calls",
    title: "Follow-up calls",
    role: DESK,
    poster: "list",
    setup: async (ui) => {
      await ui.signIn(DESK);
      // Warm the list unrecorded, and pick the first overdue patient with a mobile and one
      // follow-up (so booking doesn't also close another).
      await ui.goto("/appointments");
      await ui.waitForEl({ role: "heading", name: "Follow-up calls" });
      await ui.networkIdle();
      const pick = await ui.eval(`(() => {
        for (const btn of document.querySelectorAll("button[aria-label^='Book follow-up for ']")) {
          const name = btn.getAttribute("aria-label").replace("Book follow-up for ", "");
          let row = btn; while (row && !row.querySelector("a[href^='tel:']") && row.parentElement && row.parentElement.querySelectorAll("button[aria-label^='Book follow-up for ']").length === 1) row = row.parentElement;
          const tel = row && row.querySelector("a[href^='tel:']");
          if (tel && /was due/.test(row.innerText) && !/\\d follow-ups/.test(row.innerText)) return { name, phone: tel.textContent.trim() };
        }
        return null;
      })()`);
      if (!pick) throw new Error("no overdue follow-up with a mobile number to call");
      ui.ctx.followUp = pick;
      await ui.goto("/");
      await ui.waitForEl({ role: "link", name: "Appointments", exact: true });
      await ui.settle();
    },
    steps: [
      {
        key: "open",
        line: "Patients the doctor asked to see again land on one list.",
        hold: 900,
        run: async (ui) => {
          await ui.click({ role: "link", name: "Appointments", exact: true });
          await ui.waitForEl({ role: "heading", name: "Follow-up calls" });
          await ui.waitForEl({
            role: "button",
            name: `Book follow-up for ${ui.ctx.followUp.name}`,
          });
          await ui.networkIdle();
        },
      },
      {
        key: "list",
        line: "Overdue first, with the number to call.",
        hold: 1200,
        run: async (ui) => {
          await ui.hover({ role: "link", name: ui.ctx.followUp.phone });
        },
      },
      {
        key: "action",
        line: "Call, book the visit, and it drops off the list.",
        hold: 1300,
        run: async (ui) => {
          const { name } = ui.ctx.followUp;
          await ui.click({ role: "button", name: `Book follow-up for ${name}` });
          await ui.waitForEl({ role: "radio", within: "@dialog" });
          await ui.click({ role: "radio", within: "@dialog", index: 0 });
          await ui.selectOption({ role: "combobox", name: "Time", within: "@dialog" }, null);
          await ui.click({
            role: "button",
            name: "Book follow-up",
            exact: true,
            within: "@dialog",
          });
          // The page behind a dialog is aria-hidden: wait for the dialog to close first.
          await ui.waitFor(`!document.querySelector("[role=dialog]")`, { what: "dialog closed" });
          await ui.waitFor(
            `!__rec.has({ role: "button", name: ${JSON.stringify(`Book follow-up for ${name}`)} })`,
            { what: `${name} off the list` },
          );
        },
      },
    ],
  },

  {
    id: "03-doctor-fathima",
    title: "The doctor opens a patient",
    role: DOCTOR,
    poster: "HbA1c",
    setup: async (ui) => {
      await ui.signIn(DOCTOR);
      // The doctor's queue is a list (with "Call next"), not lanes.
      await ui.waitForEl({ role: "link", name: "Fathima Beevi" });
      await ui.waitText("With doctor");
    },
    steps: [
      {
        key: "open",
        line: "Dr. Anu opens Fathima Beevi, here for her diabetes follow-up.",
        hold: 900,
        run: async (ui) => {
          await openFromQueue(ui, "Fathima Beevi");
          await ui.waitForEl({ role: "heading", name: "Check during this visit" });
          // Precondition (spec 11 Data 4): a reminder suggests HbA1c.
          await ui.waitText("HbA1c rising");
        },
      },
      {
        key: "vitals",
        line: "Today's vitals sit next to her last visit, so changes stand out.",
        hold: 1200,
        run: async (ui) => {
          await ui.scrollTo({ role: "heading", name: "Today's vitals against the last visit" });
          await ui.hover({ role: "any", name: /^last \d+\/\d+ · / });
        },
      },
      {
        key: "HbA1c",
        line: "Her HbA1c has been rising.",
        hold: 1600,
        run: async (ui) => {
          await ui.scrollTo({ role: "heading", name: "Labs", exact: true });
          await ui.click({ role: "button", name: /^HbA1c/, within: "Labs" });
          await ui.waitText(/Result/);
          await ui.settle();
        },
      },
      {
        key: "reminders",
        line: "Simple reminders suggest what to check during this visit — always for the doctor to decide.",
        hold: 1200,
        run: async (ui) => {
          await ui.scrollTo({ role: "heading", name: "Check during this visit" });
          await ui.hover({ role: "any", name: "HbA1c rising", exact: true });
          await ui.pause(600);
          await ui.hover({ role: "any", name: "Rule-based reminders · verify before acting" });
        },
      },
    ],
  },

  {
    id: "04-finish-visit",
    title: "Finishing the visit",
    role: DOCTOR,
    poster: "follow-up",
    setup: async (ui) => {
      await ui.signIn(DOCTOR);
      await openFromQueue(ui, "Fathima Beevi");
    },
    steps: [
      {
        key: "finish",
        line: "Finishing the visit is one panel.",
        hold: 700,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Finish visit", exact: true });
          await ui.waitForEl({ role: "textbox", name: "Medicine 1", within: "@dialog" });
          await ui.settle();
        },
      },
      {
        key: "metf",
        line: "Type a few letters — metformin.",
        hold: 400,
        run: async (ui) => {
          await ui.fill({ role: "textbox", name: "Medicine 1", within: "@dialog" }, "metf");
          await ui.waitForEl({ role: "option", name: "Metformin 500 mg tablet" });
          await ui.click({ role: "option", name: "Metformin 500 mg tablet" });
          await ui.waitGone(/Metformin 1000 mg SR tablet\s*Diabetes/);
        },
      },
      {
        key: "dose",
        line: "One, zero, one: morning and night, after food, for thirty days.",
        hold: 700,
        run: async (ui) => {
          await ui.fill({ role: "textbox", name: "Morning, medicine 1", within: "@dialog" }, "1");
          await ui.fill({ role: "textbox", name: "Afternoon, medicine 1", within: "@dialog" }, "0");
          await ui.fill({ role: "textbox", name: "Night, medicine 1", within: "@dialog" }, "1");
          await ui.click({ role: "radio", name: "After food", exact: true, within: "@dialog" });
          await ui.fill({ role: "textbox", name: "Days, medicine 1", within: "@dialog" }, "30");
        },
      },
      {
        key: "reminder",
        line: "Add the HbA1c test the reminder suggested.",
        hold: 900,
        run: async (ui) => {
          await ui.click({ role: "button", name: "+ Investigation: HbA1c", within: "@dialog" });
          await ui.waitText("(from a reminder)");
        },
      },
      {
        key: "follow-up",
        line: "Ask to see her again in about a month.",
        hold: 900,
        run: async (ui) => {
          await ui.click({ role: "radio", name: "1 month", exact: true, within: "@dialog" });
          await ui.waitFor(
            `document.querySelector("[data-rec-target]")?.getAttribute("aria-checked") === "true" || document.querySelector("[data-rec-target]")?.getAttribute("data-state") === "checked"`,
            { what: "1 month chosen" },
          );
        },
      },
      {
        key: "done",
        line: "Finish — the prescription is signed and she moves to checkout.",
        hold: 1600,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Finish visit", exact: true, within: "@dialog" });
          await ui.waitText("Visit finished: Fathima Beevi");
        },
      },
    ],
  },

  {
    id: "05-checkout-print-verify",
    title: "Checkout, prescription, verification",
    role: DESK,
    poster: "slip",
    setup: async (ui) => {
      await ui.signIn(DESK);
      await ui.laneHas("Checkout", "Fathima Beevi");
    },
    steps: [
      {
        key: "checkout",
        line: "At checkout, the desk prints her prescription.",
        hold: 300,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Check out Fathima Beevi" });
          await ui.waitForEl({ role: "link", name: "Print prescription" });
          await ui.waitText("Metformin 500 mg tablet");
          await ui.settle();
          await ui.pause(500);
          await ui.followNewTab(() => ui.click({ role: "link", name: "Print prescription" }));
          await ui.waitText(/Verify: .*RX-[A-Z0-9]{5}-[A-Z0-9]{5}/, { timeout: 30_000 });
          await ui.waitFor(`[...document.images].every((i) => i.complete)`, {
            what: "slip images",
          });
          await ui.settle();
        },
      },
      {
        key: "slip",
        line: "The clinic's letterhead, her medicines, the doctor's signature — and a verification code.",
        hold: 1000,
        run: async (ui) => {
          await ui.hover({ role: "any", name: "Metformin 500 mg tablet" });
          await ui.pause(500);
          await ui.scrollTo({ role: "any", name: /^Verify: / });
          await ui.hover({ role: "any", name: /^Verify: / });
          // Read the code off the slip, as a person reads it.
          ui.ctx.rxCode = (await ui.eval("document.body.innerText")).match(
            /RX-[A-Z0-9]{5}-[A-Z0-9]{5}/,
          )[0];
        },
      },
      {
        key: "verify",
        line: "Anyone holding the slip, like a pharmacist, can check that code.",
        hold: 300,
        run: async (ui) => {
          await ui.goto("/verify");
          await ui.waitForEl({ role: "textbox", name: "Verification code" });
          await ui.settle();
          await ui.fill({ role: "textbox", name: "Verification code" }, ui.ctx.rxCode);
        },
      },
      {
        key: "valid",
        line: "Valid, issued by Dr. Anu Darshini today, one medicine. A changed slip would fail.",
        hold: 2000,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Check", exact: true });
          await ui.waitText("Valid prescription");
        },
      },
    ],
  },

  {
    id: "06-practice",
    title: "Practice",
    role: DOCTOR,
    poster: "periods",
    setup: async (ui) => {
      await ui.signIn(DOCTOR);
      // Warm the dashboard's data once, unrecorded, then start from the queue.
      await ui.goto("/practice");
      await ui.waitForEl({ role: "heading", name: "Visits per day" });
      await ui.networkIdle();
      await ui.goto("/");
      await ui.settle();
    },
    steps: [
      {
        key: "tiles",
        line: "Practice shows how the clinic is doing.",
        hold: 900,
        run: async (ui) => {
          await ui.click({ role: "link", name: "Practice", exact: true });
          await ui.waitForEl({ role: "heading", name: "Visits per day" });
          await ui.networkIdle();
          await ui.waitFor(`!document.querySelector("[aria-busy=true]")`, { what: "tiles loaded" });
          await ui.settle();
        },
      },
      {
        key: "periods",
        line: "Visits, new patients, waiting times and money — against the period before.",
        hold: 900,
        run: async (ui) => {
          for (const period of ["Last 7 days", "Last 30 days", "Last 90 days"]) {
            await ui.click({ role: "button", name: period, exact: true });
            await ui.networkIdle();
            await ui.waitFor(`!document.querySelector("[aria-busy=true]")`, { what: period });
            await ui.settle();
            await ui.pause(300);
          }
        },
      },
      {
        key: "charts",
        line: "Sixty days of clinic history, from the same records the clinic works in.",
        hold: 600,
        run: async (ui) => {
          for (const heading of [
            "Visits per day",
            "What you treated most",
            "Follow-ups",
            "Collections",
          ]) {
            await ui.scrollTo({ role: "heading", name: heading, exact: true }, { block: "start" });
            await ui.pause(500);
          }
        },
      },
    ],
  },

  {
    id: "07a-register",
    title: "Registering a new patient at the desk",
    role: DESK,
    poster: "details",
    setup: async (ui) => {
      await ui.signIn(DESK);
    },
    steps: [
      {
        key: "open",
        line: "A walk-in who's new to the clinic? Register them right from the booking screen.",
        hold: 600,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Book appointment" });
          await ui.click({ role: "button", name: "New patient", within: "@dialog" });
          await ui.waitForEl({ role: "textbox", name: "Given name", within: "@dialog" });
          await ui.settle();
        },
      },
      {
        key: "details",
        line: "Name, sex, date of birth, address — and their ABHA ID, the Indian national health ID, if they have one.",
        hold: 900,
        run: async (ui) => {
          await ui.fill({ role: "textbox", name: "Given name", within: "@dialog" }, "Eliseo");
          await ui.fill({ role: "textbox", name: "Family name", within: "@dialog" }, "Nader");
          await ui.click({ role: "radio", name: "Male", exact: true, within: "@dialog" });
          // 2 Aug 1973. Chromium runs with --lang=en-GB (chromium-l10n), so the field is dd/mm/yyyy.
          await ui.fillDate(
            { role: "textbox", name: "Date of birth", within: "@dialog" },
            "1973-08-02",
            "02081973",
          );
          await ui.fill(
            { role: "textbox", name: /^Address/, within: "@dialog" },
            "Auroville, Tamil Nadu 605101",
          );
          await ui.fill(
            { role: "textbox", name: "ABHA address or number", within: "@dialog" },
            "eliseo.nader@sbx",
          );
        },
      },
      {
        key: "created",
        line: "Book and check in, and they join the queue with a token.",
        hold: 1500,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Create patient", within: "@dialog" });
          await ui.waitForEl({ role: "textbox", name: "Reason for visit", within: "@dialog" });
          await ui.waitText("Eliseo Nader");
          await ui.fill(
            { role: "textbox", name: "Reason for visit", within: "@dialog" },
            "New patient, joint pain and tiredness",
          );
          await ui.click({ role: "button", name: "Book & check in", within: "@dialog" });
          await ui.waitText(/checked in/);
          await ui.waitForEl({ role: "link", name: "Eliseo Nader" });
          // His id, for cleanup, from his card's link (not shown on screen).
          ui.ctx.patientId = await ui.eval(
            `[...document.querySelectorAll("a[href^='/patient/']")].find((a) => a.textContent.includes("Eliseo Nader")).getAttribute("href").split("/")[2].split("?")[0]`,
          );
          await ui.laneHas("Waiting for vitals", "Eliseo Nader");
        },
      },
    ],
  },

  {
    id: "07b-consent-desk",
    title: "Records from other facilities — at the desk",
    role: DESK,
    poster: "agreed",
    // Starts on his page (spec 11 decision, 25 Nov).
    setup: async (ui) => {
      await ui.signIn(DESK);
      await ui.waitForEl({ role: "link", name: "Eliseo Nader" });
      await openFromQueue(ui, "Eliseo Nader");
      ui.ctx.patientId = await ui.eval("location.pathname.split('/')[2]");
    },
    steps: [
      {
        key: "found",
        line: "The ABHA ID shows they have records at another hospital — Phoenix shows only that they exist.",
        hold: 1000,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Look for records at other facilities" });
          await ui.waitText("Records found at Synthea General Hospital");
          await ui.hover({ role: "any", name: "Records found at Synthea General Hospital" });
        },
      },
      {
        key: "code",
        line: "To share them, the patient needs a code sent to their phone.",
        hold: 300,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Confirm it's the patient" });
          await ui.click({ role: "button", name: "Send the code to the patient" });
          await ui.click({ role: "button", name: "Show the patient's phone" });
          await ui.waitForEl({ role: "button", name: "Back", within: "@dialog" });
          await ui.settle();
          // Read the code off the patient's phone, as a person reads it (no API call).
          const shown = await ui.eval(
            `[...document.querySelectorAll("[role=dialog]")].map((d) => d.innerText).join(" ")`,
          );
          const m = /(\d{3})\s?(\d{3})/.exec(shown);
          if (!m) throw new Error("no 6-digit code on the patient's phone");
          ui.ctx.otp = m[1] + m[2];
          await ui.pause(1400);
          await ui.click({ role: "button", name: "Back", within: "@dialog" });
          await ui.waitForEl({ role: "textbox", name: "Enter the code the patient received" });
          await ui.fill(
            { role: "textbox", name: "Enter the code the patient received" },
            ui.ctx.otp,
          );
          await ui.click({ role: "button", name: "Check the code" });
          await ui.waitText("Share all my records");
        },
      },
      {
        key: "choices",
        line: "They then choose what to share — everything, recent only, or just their basic details.",
        hold: 600,
        run: async (ui) => {
          await ui.click({ role: "button", name: /^1\. Share all my records/ });
          await ui.waitForEl({ role: "button", name: "Patient agreed" });
        },
      },
      {
        key: "agreed",
        line: "The patient then agrees. Sharing is time-limited, for treatment only.",
        hold: 1000,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Patient agreed" });
          await ui.waitText(/Shared by the patient · for treatment · until/);
          await ui.hover({ role: "any", name: /^Shared by the patient · for treatment · until/ });
        },
      },
    ],
  },

  {
    id: "07c-consent-doctor",
    title: "Records from other facilities — the doctor",
    role: DOCTOR,
    poster: "panel",
    setup: async (ui) => {
      await ui.signIn(DOCTOR);
      // "Patient agreed" copied the network record's name: he is now Eliseo Laverne Nader.
      await ui.waitForEl({ role: "link", name: ELISEO });
    },
    steps: [
      {
        key: "panel",
        line: "The doctor sees their hospital records in their own panel, kept apart from the clinic's notes.",
        hold: 600,
        run: async (ui) => {
          await openFromQueue(ui, ELISEO);
          await ui.scrollTo({ role: "heading", name: "From other facilities" }, { block: "start" });
          await ui.waitText("Synthea General Hospital");
          await ui.networkIdle();
          await ui.settle();
          await ui.pause(1200);
          await ui.scrollBy(320);
          await ui.pause(1000);
        },
      },
      {
        key: "withdraw",
        line: "The patient can withdraw sharing at any time.",
        hold: 900,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Withdraw sharing" });
          await ui.waitText("Withdraw sharing?");
        },
      },
      {
        key: "ended",
        line: "Access ends at once. Anything already copied into the notes stays.",
        hold: 1600,
        run: async (ui) => {
          await ui.click({ role: "button", name: "Withdraw sharing", within: "@dialog" });
          await ui.waitText(/Sharing ended/);
        },
      },
    ],
  },
];

/** Words in a voice line (for the 2.6 words/second screen-time rule). */
export const words = (line) => line.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
