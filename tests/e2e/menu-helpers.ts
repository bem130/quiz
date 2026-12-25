import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/** 通常起動で一覧の読み込みを待ち、出題に使うパターンを明示的に選ぶ。 */
export async function selectAll(page: Page): Promise<void> {
    await expect(page.locator('input[data-pattern-id]').first()).toBeEnabled();
    await page.getByRole('button', { name: 'すべて選択', exact: true }).click();
}
