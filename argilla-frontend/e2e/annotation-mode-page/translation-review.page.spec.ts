import { test, expect } from "@playwright/test";
import {
  mockAllDatasets,
  mockFeedbackTaskDataset,
  newDatasetsMocked,
} from "../common";

const languages = [
  ["french", "French", "Le livre est sur la table."],
  ["darija_arabic", "Darija Arabic", "الكتاب فوق الطبلة."],
  ["darija_latin", "Darija Latin", "Lktab foq tabla."],
  ["english", "English", "The book is on the table."],
];
const dataset = newDatasetsMocked[0];
const userId = "3e760b76-e19a-480a-b436-a85812b98843";
const timestamp = "2026-11-02T12:00:00";
const criteria = [
  "transliteration",
  "english_translation",
  "french_translation",
];

async function openReview(
  page,
  datasetName = "e002-doda-assisted-review-v1",
  longText: boolean | string[] = false,
  initialResponses: Record<string, any> = {},
  firstRecordDecisions: string[] = []
) {
  const savedResponses: Record<string, any> = { ...initialResponses };

  // Every API request stays in the fixture, including writes.
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    let json: any = { items: [] };
    if (path.endsWith("/settings")) json = {};
    if (path.endsWith("/token"))
      json = { access_token: "fixture-token", token_type: "bearer" };
    if (path.endsWith("/me"))
      json = {
        id: userId,
        username: "reviewer",
        first_name: "Reviewer",
        last_name: "",
        role: "admin",
        workspaces: [],
      };
    if (path.endsWith("/fields"))
      json = {
        items: languages.map(([name, title]) => ({
          id: `field-${name}`,
          name,
          title,
          required: true,
          settings: { type: "text", use_markdown: false },
        })),
      };
    if (path.endsWith("/questions"))
      json = {
        items: [
          ...languages.map(([name, title]) => ({
            id: `q-${name}`,
            name: `final_${name}`,
            title,
            required: true,
            description: "",
            settings: { type: "text", use_markdown: false },
          })),
          ...criteria.map((name) => ({
            id: `q-${name}`,
            name,
            title: {
              transliteration:
                "Final Arabic and Latin Darija represent the same words?",
              english_translation:
                "Final English and both Darija texts preserve the same meaning?",
              french_translation:
                "Final French and both Darija texts preserve the same meaning?",
            }[name],
            required: true,
            description: "",
            settings: {
              type: "label_selection",
              options: ["accept", "reject", "needs_edit"].map((value) => ({
                value,
                text: value,
              })),
              visible_options: 3,
            },
          })),
        ],
      };
    if (path.endsWith("/records/search")) {
      json = {
        total: 2,
        items: [1, 2].map((number) => {
          const recordId = `record-${number}`;
          const resps = savedResponses[recordId]
            ? [savedResponses[recordId]]
            : [];
          return {
            query_score: null,
            record: {
              id: recordId,
              fields: Object.fromEntries(
                languages.map(([name]) => [name, `Original ${name}`])
              ),
              metadata: {},
              responses: resps,
              inserted_at: timestamp,
              updated_at: timestamp,
              suggestions: [
                ...languages.map(([name, , value], index) => ({
                  id: `s-${name}`,
                  question_id: `q-${name}`,
                  value: Array.isArray(longText)
                    ? longText[index]
                    : longText
                    ? `${value} `.repeat(12)
                    : number === 1
                    ? value
                    : `${value} 2`,
                  agent: "gemini",
                  score: null,
                })),
                ...(number === 1
                  ? firstRecordDecisions.map((value, index) => ({
                      id: `s-${criteria[index]}`,
                      question_id: `q-${criteria[index]}`,
                      value,
                      agent: "gemini",
                      score: null,
                    }))
                  : []),
              ],
            },
          };
        }),
      };
      await route.fulfill({ json });
      return;
    }
    if (path.endsWith("/metrics")) {
      const respList = Object.values(savedResponses);
      const submitted = respList.filter((r) => r.status === "submitted").length;
      const discarded = respList.filter((r) => r.status === "discarded").length;
      const draft = respList.filter((r) => r.status === "draft").length;
      json = {
        records: { count: 2 },
        responses: {
          count: respList.length,
          submitted,
          discarded,
          draft,
        },
      };
      await route.fulfill({ json });
      return;
    }
    if (path.includes("/responses")) {
      if (route.request().method() === "POST") {
        const match = path.match(/\/records\/([^/]+)\/responses/);
        const recordId = match ? match[1] : "record-1";
        const postData = route.request().postDataJSON();
        const saved = {
          id: `saved-response-${recordId}`,
          record_id: recordId,
          user_id: userId,
          status: postData.status,
          values: postData.values,
          inserted_at: timestamp,
          updated_at: timestamp,
        };
        savedResponses[recordId] = saved;
        await route.fulfill({ json: saved });
        return;
      }
      if (route.request().method() === "PUT") {
        const responseId = path.split("/").pop();
        const postData = route.request().postDataJSON();
        let targetRecordId = "record-1";
        for (const [rId, resp] of Object.entries(savedResponses)) {
          if (resp.id === responseId) {
            targetRecordId = rId;
            break;
          }
        }
        const updated = {
          id: responseId,
          record_id: targetRecordId,
          user_id: userId,
          status: postData.status,
          values: postData.values,
          inserted_at: timestamp,
          updated_at: timestamp,
        };
        savedResponses[targetRecordId] = updated;
        await route.fulfill({ json: updated });
        return;
      }
    }
    await route.fulfill({ json });
  });
  await mockAllDatasets(page);
  await mockFeedbackTaskDataset(page, {
    datasetId: dataset.id,
    workspaceId: dataset.workspace_id,
  });
  await page.goto("/sign-in");
  await page.route("**/api/v1/me/workspaces", (route) =>
    route.fulfill({
      json: { items: [{ id: dataset.workspace_id, name: "Review" }] },
    })
  );
  const currentDataset = {
    ...dataset,
    name: datasetName,
    distribution: { strategy: "overlap", min_submitted: 1 },
    metadata: {},
    allow_extra_metadata: true,
  };
  await page.route("**/api/v1/me/datasets", (route) =>
    route.fulfill({ json: { items: [currentDataset] } })
  );
  await page.route(`**/api/v1/datasets/${dataset.id}`, (route) =>
    route.fulfill({ json: currentDataset })
  );
  await page.locator('input[type="text"]').fill("fixture");
  await page.locator('input[type="password"]').fill("fixture");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.goto(`/dataset/${dataset.id}/annotation-mode`);
  await expect(page.locator(".translation-review")).toBeVisible();
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
  { width: 360, height: 800 },
]) {
  test(`read, edit and submit four translations at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openReview(page);
    const cards = page.locator(".translation-review__cards");
    await expect(cards.locator("[contenteditable]")).toHaveCount(4);
    await expect(cards.locator("[contenteditable]").first()).toHaveText(
      languages[0][2]
    );
    await page.screenshot({
      path: `test-results/before-${viewport.width}.png`,
      fullPage: true,
    });
    const buttons = page.locator(".translation-review .button--submit");
    await expect(buttons).toBeDisabled();
    const before = await cards.locator("[contenteditable]").allTextContents();
    await page
      .getByRole("combobox", { name: "Review text size", exact: true })
      .selectOption("22");
    await expect(cards.locator(".content__text").first()).toHaveCSS(
      "font-size",
      "22px"
    );
    expect(await cards.locator("[contenteditable]").allTextContents()).toEqual(
      before
    );
    await page
      .getByRole("combobox", { name: "Review text size", exact: true })
      .selectOption("20");
    const cardBounds = await cards.boundingBox();
    expect(cardBounds!.y + cardBounds!.height).toBeLessThan(viewport.height);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
    await cards
      .locator("[contenteditable]")
      .first()
      .fill("Le livre est posé sur la table.");
    await expect(page.locator(".overall-decision")).toHaveCount(1);
    await expect(
      page.locator(".translation-review__judgments .questions > div")
    ).toHaveCount(0);
    await page.getByRole("radio", { name: "Accept", exact: true }).check();
    await expect(buttons).toBeEnabled();
    const submitBounds = await buttons.boundingBox();
    expect(submitBounds!.y + submitBounds!.height).toBeLessThanOrEqual(
      viewport.height
    );
    const request = page.waitForRequest(
      (req) =>
        req.url().endsWith("/records/record-1/responses") &&
        req.method() === "POST"
    );
    await buttons.click();
    const payload = (await request).postDataJSON();
    expect(payload.status).toBe("submitted");
    for (const name of [
      "transliteration",
      "english_translation",
      "french_translation",
    ]) {
      expect(payload.values[name].value).toBe("accept");
    }
    expect(payload.values.final_french.value).toBe(
      "Le livre est posé sur la table."
    );
    await expect(page.getByLabel("Current Record")).toHaveText("2");
    await expect
      .poll(() =>
        page
          .locator(".translation-review .questions-form__content")
          .evaluate((element) => element.scrollTop)
      )
      .toBe(0);
    await page.screenshot({
      path: `test-results/translation-review-${viewport.width}.png`,
      fullPage: true,
    });
  });
}

test("wide review gives text and actions room while honoring saved text sizes", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await openReview(page);

  const review = page.locator(".translation-review");
  const editors = review.locator(".translation-review__cards .content__text");
  const size = review.getByRole("combobox", { name: "Review text size" });
  await expect(editors.first()).toHaveCSS("font-size", "24px");
  await expect(editors.nth(1)).toHaveCSS("font-size", "27px");
  await expect(editors.nth(1)).toHaveCSS("direction", "rtl");
  const french = (await editors.first().boundingBox())!;
  const arabic = (await editors.nth(1).boundingBox())!;
  expect(french.height).toBeGreaterThanOrEqual(104);
  expect(arabic.y).toBe(french.y);
  expect(arabic.x - (french.x + french.width)).toBeGreaterThanOrEqual(16);
  expect(french.x).toBeGreaterThan(100);

  const controls = [
    ...["Accept", "Reject"].map((name) =>
      review.locator(".overall-decision label").filter({ hasText: name })
    ),
    ...["discard", "draft", "submit"].map((action) =>
      review.locator(`button.button--${action}`)
    ),
  ];
  const bounds = await Promise.all(
    controls.map(async (control) => {
      await expect(control).toBeInViewport({ ratio: 1 });
      const box = (await control.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(54);
      return box;
    })
  );
  for (const [previous, next] of [
    [0, 1],
    [2, 3],
    [3, 4],
  ]) {
    expect(
      bounds[next].x - (bounds[previous].x + bounds[previous].width)
    ).toBeGreaterThanOrEqual(12);
  }
  await expect(controls[4]).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("wide-review.png") });
  await review.getByRole("radio", { name: "Accept" }).check();
  await expect(controls[4]).toBeEnabled();

  await size.selectOption("22");
  await page.reload();
  await expect(editors.first()).toHaveCSS("font-size", "22px");
  await expect(editors.nth(1)).toHaveCSS("font-size", "25px");
  await size.selectOption({ label: "Auto" });
  await expect(editors.first()).toHaveCSS("font-size", "24px");
  await page.setViewportSize({ width: 390, height: 650 });
  await expect(editors.first()).toHaveCSS("font-size", "20px");
  await expect(editors.nth(1)).toHaveCSS("font-size", "23px");
  await expect(controls[4]).toBeInViewport({ ratio: 1 });
});

test("other datasets retain their separate judgments", async ({ page }) => {
  await openReview(page, "another-translation-dataset", false, {}, [
    "needs_edit",
    "reject",
    "accept",
  ]);
  await expect(page.locator(".overall-decision")).toHaveCount(0);
  await expect(
    page.locator(".translation-review__judgments .questions > div")
  ).toHaveCount(3);
  await expect(page.locator(".button--submit")).toBeEnabled();
});

test("Needs edit requires a final decision even when another criterion is rejected", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const writes: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().includes("/responses") &&
      ["POST", "PUT"].includes(request.method())
    )
      writes.push(request.postDataJSON().status);
  });
  await openReview(page, undefined, false, {}, [
    "needs_edit",
    "reject",
    "accept",
  ]);

  const submit = page.locator(".button--submit");
  const guidance = page.getByText(
    "Needs edit. Choose Accept or Reject before submitting."
  );
  const accept = page.getByRole("radio", { name: "Accept", exact: true });
  const reject = page.getByRole("radio", { name: "Reject", exact: true });
  await expect(guidance).toBeVisible();
  await expect(accept).not.toBeChecked();
  await expect(reject).not.toBeChecked();
  await expect(page.getByRole("radio", { name: "Needs edit" })).toHaveCount(0);
  await expect(submit).toBeDisabled();
  await page.keyboard.press("Enter");

  await page.locator(".standard-view-button").click();
  await expect(page.locator(".wrapper__form")).toBeVisible();
  await expect(guidance).toBeVisible();
  await expect(submit).toBeDisabled();
  await page.keyboard.press("Enter");

  await page.getByRole("button", { name: "Switch to Bulk Mode" }).click();
  await expect(page.getByLabel("Bulk Annotation View")).toBeVisible();
  await page.locator(".wrapper__records__header__checkbox").click();
  await expect(page.getByText("2 records selected")).toBeVisible();
  const bulkForm = page.locator(".bulk__container .questions-form");
  const bulkTexts = bulkForm.locator('[contenteditable="true"]');
  for (const [index, [, , value]] of languages.entries()) {
    await bulkTexts.nth(index).fill(value);
  }
  await bulkForm.locator('label[for="transliteration_needs_edit"]').click();
  await bulkForm.locator('label[for="english_translation_reject"]').click();
  await bulkForm.locator('label[for="french_translation_accept"]').click();
  await expect(guidance).toBeVisible();
  await expect(submit).toBeDisabled();
  await page.keyboard.press("Enter");
  await bulkForm.locator('label[for="transliteration_accept"]').click();
  await expect(submit).toBeEnabled();

  await page.getByRole("button", { name: "Switch to Focus Mode" }).click();
  await expect(page.locator(".translation-review")).toBeVisible();
  await page.locator(".button--draft").click();
  await expect(page.locator(".translation-review .status-tag")).toHaveClass(
    /--draft/
  );
  await page.reload();
  await expect(guidance).toBeVisible();
  await expect(submit).toBeDisabled();
  expect(writes).toEqual(["draft"]);

  await reject.check();
  await expect(guidance).toHaveCount(0);
  await expect(submit).toBeEnabled();
  const update = page.waitForRequest(
    (request) =>
      request.url().includes("/responses/") && request.method() === "PUT"
  );
  await page.keyboard.press("Enter");
  const payload = (await update).postDataJSON();
  expect(payload.status).toBe("submitted");
  for (const name of criteria) {
    expect(payload.values[name].value).toBe("reject");
  }
  await expect(page.getByLabel("Current Record")).toHaveText("2");
  expect(writes).toEqual(["draft", "submitted"]);
});

test("mobile actions stay reachable without overlapping long review content", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 650 });
  await openReview(page, "e002-doda-assisted-review-v1", true);
  const content = page.locator(".translation-review .questions-form__content");
  const submit = page.locator(".translation-review .button--submit");
  const footer = page.locator(".translation-review .footer-form");
  await expect(submit).toBeInViewport();
  await expect(submit).toBeDisabled();
  for (const name of ["Accept", "Reject"]) {
    await expect(
      page.getByRole("radio", { name, exact: true })
    ).toBeInViewport();
  }
  const scroll = await content.evaluate((element) => ({
    height: element.clientHeight,
    total: element.scrollHeight,
  }));
  expect(scroll.total).toBeGreaterThan(scroll.height);
  expect(
    (await content.boundingBox())!.y + (await content.boundingBox())!.height
  ).toBeLessThanOrEqual((await footer.boundingBox())!.y + 1);
  await page.getByRole("radio", { name: "Accept", exact: true }).check();
  await expect(submit).toBeEnabled();
  await content.evaluate((element) => {
    element.scrollTop = 0;
  });
  await expect(submit).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 400 });
  for (const name of ["Accept", "Reject"]) {
    await expect(
      page.getByRole("radio", { name, exact: true })
    ).toBeInViewport();
  }
  await expect(submit).toBeInViewport();
  await expect(
    page.locator(".translation-review .button--draft")
  ).toBeInViewport();
  await page.screenshot({ path: "test-results/mobile-persistent-actions.png" });
  await page.getByRole("radio", { name: "Reject", exact: true }).check();
  const saved = page.waitForRequest(
    (request) =>
      request.url().endsWith("/records/record-1/responses") &&
      request.method() === "POST"
  );
  await submit.click();
  const payload = (await saved).postDataJSON();
  for (const name of [
    "transliteration",
    "english_translation",
    "french_translation",
  ]) {
    expect(payload.values[name].value).toBe("reject");
  }
  await expect(page.getByLabel("Current Record")).toHaveText("2");
});

test("phone reading space fits the reference sample at readable sizes and retains navigation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 650 });
  const texts = [
    "Le médecin m'a fait un bilan de santé la semaine dernière et a dit que j'étais en pleine forme.",
    "طبيب دوز ليا ديك سيمانا أ گال ليا راني صحيح فصيح.",
    "tbib dowz lia dik simana o galia rani s7i7 fsi7.",
    "The doctor gave me a check-up last week and said I was as fit as a fiddle.",
  ];
  await openReview(page, "e002-doda-assisted-review-v1", texts);
  const content = page.locator(".translation-review .questions-form__content");
  const cards = page.locator(".translation-review__cards");
  const lastEditor = cards.locator("[contenteditable]").last();
  const size = page.getByRole("combobox", {
    name: "Review text size",
    exact: true,
  });
  await expect(page.locator(".header-area")).toBeHidden();
  for (const pixels of [18, 20, 22, 24, 28, 32]) {
    await size.selectOption(String(pixels));
    await expect(cards.locator(".content__text").first()).toHaveCSS(
      "font-size",
      `${pixels}px`
    );
    expect(await cards.locator("[contenteditable]").allTextContents()).toEqual(
      texts
    );
    await expect(
      page.getByRole("radio", { name: "Accept", exact: true })
    ).toBeInViewport();
    await expect(
      page.locator(".translation-review .button--submit")
    ).toBeInViewport();
    if (pixels === 18) {
      const last = await lastEditor.boundingBox();
      const area = await content.boundingBox();
      expect(last!.y + last!.height).toBeLessThanOrEqual(
        area!.y + area!.height
      );
    } else if (pixels === 20) {
      await lastEditor.scrollIntoViewIfNeeded();
      await expect(lastEditor).toBeInViewport({ ratio: 1 });
      await expect(
        page.locator(".translation-review .button--submit")
      ).toBeInViewport();
    }
  }
  await size.selectOption("20");
  await content.evaluate((element) =>
    element.scrollTo({ top: 0, behavior: "instant" })
  );
  await page.getByLabel("Review tools", { exact: true }).click();
  await page
    .getByRole("button", { name: "Show or hide dataset navigation" })
    .click();
  await expect(page.locator(".header-area")).toBeVisible();
  await page.getByLabel("Review tools", { exact: true }).click();
  await page
    .getByRole("button", { name: "Show or hide dataset navigation" })
    .click();
  await expect(page.locator(".header-area")).toBeHidden();
  await page.screenshot({ path: "test-results/mobile-reference-sample.png" });
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
  { width: 360, height: 800 },
]) {
  test(`submission lifecycle, status persistence, unchanged submission guard, and correction at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await openReview(page);

    const submitBtn = page.locator(".translation-review .button--submit");
    const statusTag = page.locator(".translation-review .status-tag");
    const questionsForm = page.locator(".translation-review .questions-form");
    const prevButton = page.locator(".pagination .pagination__button").first();
    const nextButton = page.locator(".pagination .pagination__button").last();

    // 0. Initial record 1 is pending
    await expect(page.getByLabel("Current Record")).toHaveText("1");
    await expect(statusTag).toHaveClass(/--pending/);
    await expect(statusTag).toContainText(/pending/i);
    await expect(questionsForm).toHaveClass(/--pending/);
    await expect(submitBtn).toBeDisabled();

    // 1. Submit record 1
    await page.getByRole("radio", { name: "Accept", exact: true }).check();
    await expect(submitBtn).toBeEnabled();

    const submitPromise = page.waitForRequest(
      (req) =>
        req.url().endsWith("/records/record-1/responses") &&
        req.method() === "POST"
    );
    await submitBtn.click();
    await submitPromise;

    // 2. Automatically navigates to record 2
    await expect(page.getByLabel("Current Record")).toHaveText("2");
    await expect(statusTag).toHaveClass(/--pending/);

    // 3. Navigate back to record 1
    await prevButton.click();
    await expect(page.getByLabel("Current Record")).toHaveText("1");

    // 4. Confirm Submitted is displayed
    await expect(statusTag).toHaveClass(/--submitted/);
    await expect(statusTag).toContainText(/submitted/i);

    // 5. Confirm the submitted outline is visible
    await expect(questionsForm).toHaveClass(/--submitted/);
    await expect(
      page.locator(".translation-review .questions-form__content")
    ).toHaveCSS("border-color", "rgb(64, 94, 201)");

    // 6. Confirm unchanged resubmission is prevented
    await expect(submitBtn).toBeDisabled();

    // 7. Edit record 1 and verify correction submission remains possible
    const firstCard = page
      .locator(".translation-review__cards [contenteditable]")
      .first();
    await firstCard.fill("Le livre est maintenant sur la table.");
    // After modification, submit must be enabled
    await expect(submitBtn).toBeEnabled();

    // Submit correction (triggers update PUT request)
    const updatePromise = page.waitForRequest(
      (req) => req.url().includes("/responses/") && req.method() === "PUT"
    );
    await submitBtn.click();
    const updateReq = await updatePromise;
    expect(updateReq.postDataJSON().status).toBe("submitted");
    expect(updateReq.postDataJSON().values.final_french.value).toBe(
      "Le livre est maintenant sur la table."
    );

    // Advances to record 2
    await expect(page.getByLabel("Current Record")).toHaveText("2");

    // 8. Reload and confirm saved response & status are restored
    await page.reload();
    await expect(page.locator(".translation-review")).toBeVisible();
    // Return to record 1
    await prevButton.click();
    await expect(page.getByLabel("Current Record")).toHaveText("1");
    await expect(statusTag).toHaveClass(/--submitted/);
    await expect(statusTag).toContainText(/submitted/i);
    await expect(questionsForm).toHaveClass(/--submitted/);
    await expect(submitBtn).toBeDisabled();
    await expect(firstCard).toHaveText("Le livre est maintenant sur la table.");
  });
}

test("verify draft and discarded styling", async ({ page }) => {
  await openReview(page);

  const statusTag = page.locator(".translation-review .status-tag");
  const questionsForm = page.locator(".translation-review .questions-form");
  const draftBtn = page.locator(".translation-review .button--draft");
  const discardBtn = page.locator(".translation-review .button--discard");

  // Save as draft
  const draftPromise = page.waitForRequest(
    (req) =>
      req.url().endsWith("/records/record-1/responses") &&
      req.method() === "POST"
  );
  await draftBtn.click();
  const draftReq = await draftPromise;
  expect(draftReq.postDataJSON().status).toBe("draft");

  // Check draft visual styling
  await expect(statusTag).toHaveClass(/--draft/);
  await expect(statusTag).toContainText(/draft/i);
  await expect(questionsForm).toHaveClass(/--draft/);
  await expect(
    page.locator(".translation-review .questions-form__content")
  ).toHaveCSS("border-color", "rgb(8, 167, 191)");

  // Discard record
  const discardPromise = page.waitForRequest((req) =>
    req.url().includes("/responses")
  );
  await discardBtn.click();
  await discardPromise;

  // After discard, record navigates to next or updates status
  // Return to record 1 to verify discarded status
  const prevButton = page.locator(".pagination .pagination__button").first();
  await prevButton.click();
  await expect(page.getByLabel("Current Record")).toHaveText("1");
  await expect(statusTag).toHaveClass(/--discarded/);
  await expect(statusTag).toContainText(/discarded/i);
  await expect(questionsForm).toHaveClass(/--discarded/);
});

test("verify switching between compact and standard modes preserves state", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openReview(page);

  // Submit record 1
  await page.getByRole("radio", { name: "Accept", exact: true }).check();
  await page.locator(".translation-review .button--submit").click();
  await expect(page.getByLabel("Current Record")).toHaveText("2");

  // Navigate back to record 1
  await page.locator(".pagination .pagination__button").first().click();
  await expect(page.getByLabel("Current Record")).toHaveText("1");
  await expect(page.locator(".translation-review .status-tag")).toHaveClass(
    /--submitted/
  );

  // Switch to standard view
  await page.locator(".standard-view-button").click();
  await expect(page.locator(".wrapper.review-view")).toBeVisible();
  await expect(page.locator(".fields__header--right .status-tag")).toHaveClass(
    /--submitted/
  );
  await expect(page.locator(".wrapper__form")).toHaveClass(/--submitted/);
  await expect(page.locator(".wrapper__form .button--submit")).toBeDisabled();

  // Switch back to compact view
  await page
    .getByRole("button", { name: "Translation review", exact: true })
    .click();
  await expect(page.locator(".translation-review")).toBeVisible();
  await expect(page.locator(".translation-review .status-tag")).toHaveClass(
    /--submitted/
  );
  await expect(page.locator(".translation-review .questions-form")).toHaveClass(
    /--submitted/
  );
  await expect(
    page.locator(".translation-review .button--submit")
  ).toBeDisabled();
});
