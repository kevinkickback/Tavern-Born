import type { Locator } from '@playwright/test'

export async function chooseSelectOption(trigger: Locator, label: string) {
  await trigger.click()
  await trigger.page().getByRole('option', { name: label, exact: true }).click()
}
