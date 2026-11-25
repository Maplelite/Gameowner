import type { Page } from 'playwright';

/** The editor's Database window tabs (the rest are toolbar buttons). */
export const DATABASE_TABS = [
  'Items',
  'Enhancement',
  'Monsters',
  'Skills',
  'NPCs',
  'Looks',
  'Shops',
  'Tokens',
  'PvP',
  'Hot time',
  'Crafting',
  'Quests',
  'Classes',
  'Stats',
  'Audio',
  'UI theme',
  'Text',
  'Sheets',
  'Content',
];

/**
 * Clicks a section of the toolbar: its button when the bar shows it, else its item in the
 * toolbar's More sections menu (E21b: on a narrow screen some sections are only there).
 */
async function clickSection(page: Page, name: string): Promise<void> {
  const toolbar = page.getByRole('navigation', { name: 'Sections' });
  await toolbar.waitFor();
  const button = toolbar.getByRole('button', { name, exact: true });
  if ((await button.count()) > 0) {
    await button.click();
    return;
  }
  await toolbar.getByRole('button', { name: 'More sections', exact: true }).click();
  await page
    .getByRole('menu', { name: 'More sections' })
    .getByRole('menuitem', { name, exact: true })
    .click();
}

/** Opens an editor section: a toolbar button, or a tab of the Database window. */
export async function openSection(page: Page, name: string): Promise<void> {
  if (!DATABASE_TABS.includes(name)) {
    await clickSection(page, name);
    return;
  }
  const db = page.getByRole('dialog', { name: 'Database' });
  if (!(await db.isVisible())) {
    await clickSection(page, 'Database');
    await db.waitFor();
  }
  await db
    .getByRole('navigation', { name: 'Database tabs' })
    .getByRole('button', { name, exact: true })
    .click();
}

/**
 * Puts the map editor's 3D view in the side panel (as it was before the "Beside the map"
 * choice), so tests that click far across the 2D canvas have all its width. Call before goto.
 */
export async function keepSidePanel3d(page: Page): Promise<void> {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('mapEditor.view3d', 'panel');
    } catch {
      /* no storage: the default layout is used */
    }
  });
}
