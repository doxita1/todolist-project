import { expect, type Page } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startSyncServer } from '../../src/server/index'

export async function withSyncServer(run: (service: Awaited<ReturnType<typeof startSyncServer>>) => Promise<void>) {
  const dataDir = await mkdtemp(join(tmpdir(), 'dayclear-sync-e2e-'))
  try {
    const service = await startSyncServer({ port: 0, dataDir })
    try {
      await run(service)
    } finally {
      await service.close()
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
  }
}

export const accountPassword = 'dayclear-account-test'

export async function openServerConfig(page: Page) {
  const details = page.getByTestId('auth-server-config')
  if (await details.getAttribute('open') === null) await details.locator('summary').click()
}

export async function selectSelfHosted(page: Page) {
  await openServerConfig(page)
  await page.getByTestId('auth-provider-self-hosted').click()
}

export async function configureSupabase(page: Page, service: { url: string; publishableKey: string }) {
  await openServerConfig(page)
  await page.getByTestId('auth-provider-supabase').click()
  await page.getByTestId('auth-server-input').fill(service.url)
  await page.getByTestId('auth-supabase-key-input').fill(service.publishableKey)
}

export async function submitEmail(page: Page, email: string, mode: 'login' | 'register', password = accountPassword) {
  const id = (name: string) => page.getByTestId(name)
  await id('auth-mode-' + mode).click()
  await id('auth-account-input').fill(email)
  await id('auth-password-input').fill(password)
  if (mode === 'register') {
    await id('auth-displayname-input').fill('青禾')
    await id('auth-confirm-password-input').fill(password)
  }
  await id('auth-submit-btn').click()
}

export async function submitAccount(page: Page, url: string, mode: 'login' | 'register') {
  const id = (name: string) => page.getByTestId(name)
  await selectSelfHosted(page)
  await id('auth-mode-' + mode).click()
  await id('auth-server-input').fill(url)
  await id('auth-account-input').fill('dayclear.test')
  await id('auth-password-input').fill(accountPassword)
  if (mode === 'register') {
    await id('auth-displayname-input').fill('青禾')
    await id('auth-confirm-password-input').fill(accountPassword)
  }
  await id('auth-submit-btn').click()
  await expect(id('account-profile-card')).toContainText('青禾')
  await expect(id('account-profile-card')).toContainText('@dayclear.test')
  await expect(id('account-profile-card')).toContainText(url)
  await expect(id('account-sync-status')).toHaveText('已同步')
  await expect(id('account-profile-card')).toContainText(/云端版本\s*#[1-9]/)
}

export async function testConnection(page: Page, url: string) {
  await selectSelfHosted(page)
  await page.getByTestId('auth-server-input').fill(url)
  await page.getByTestId('auth-test-server-btn').click()
  await expect(page.getByTestId('auth-server-status')).toContainText(/成功|正常|可用|已连接/)
}
