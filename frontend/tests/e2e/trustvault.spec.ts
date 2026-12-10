import { expect, test } from '@playwright/test'

test.describe('TrustVault Full-Stack E2E & Security UI Flows', () => {
  test('landing page renders cleanly across desktop and mobile without console errors', async ({ page }) => {
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().includes('401')) {
        consoleErrors.push(msg.text())
      }
    })
    page.on('pageerror', (err) => consoleErrors.push(err.message))

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/')

    await expect(page.getByRole('heading', { name: /Your Documents\. Your Rules\./i })).toBeVisible()
    await expect(page.getByRole('link', { name: /Get Started/i }).first()).toBeVisible()
    await expect(page.getByText(/Defense-in-Depth Architecture/i)).toBeVisible()

    // FAQ accordion toggle
    const faqBtn = page.getByRole('button', {
      name: /Can view-only mode completely prevent screenshots/i,
    })
    await faqBtn.click()
    await expect(faqBtn).toHaveAttribute('aria-expanded', 'true')

    // Mobile responsiveness check
    await page.setViewportSize({ width: 390, height: 844 })
    const noHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 2,
    )
    expect(noHorizontalOverflow).toBe(true)

    expect(consoleErrors).toEqual([])
  })

  test('auth recovery routes show validation and honest pending backend notices', async ({ page }) => {
    await page.goto('/forgot-password')
    await expect(page.getByText('Password Reset Mailer Pending')).toBeVisible()
    await expect(page.getByText('POST /api/auth/forgot-password')).toBeVisible()
  })

  test('end-to-end upload, 6-step share, view-only restriction, immediate revoke, audit, and cleanup', async ({
    page,
  }) => {
    const consoleErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        // Ignore expected 401/403 status logs caused intentionally during auth/negative probes
        if (!msg.text().includes('401') && !msg.text().includes('403')) {
          consoleErrors.push(msg.text())
        }
      }
    })
    page.on('pageerror', (err) => consoleErrors.push(err.message))

    const stamp = Date.now()
    const ownerEmail = `e2e.owner.${stamp}@trustvault.local`
    const recipientEmail = `e2e.recipient.${stamp}@trustvault.local`
    const password = 'TrustVault#Strong2026!'

    // 1. Register Recipient first
    await page.goto('/register')
    await expect(page.getByRole('heading', { name: 'Create your TrustVault account' })).toBeVisible()
    await page.locator('#name').fill('E2E Recipient')
    await page.locator('#email').fill(recipientEmail)
    await page.locator('#password').fill(password)
    await page.locator('#confirmPassword').fill(password)
    await page.getByRole('button', { name: /Create Account/i }).click()
    await page.waitForURL('**/login')
    await expect(page.getByRole('heading', { name: 'Sign in to TrustVault' })).toBeVisible()

    // 2. Register Owner
    await page.goto('/register')
    await expect(page.getByRole('heading', { name: 'Create your TrustVault account' })).toBeVisible()
    await page.locator('#name').fill('E2E Owner')
    await page.locator('#email').fill(ownerEmail)
    await page.locator('#password').fill(password)
    await page.locator('#confirmPassword').fill(password)
    await page.getByRole('button', { name: /Create Account/i }).click()
    await page.waitForURL('**/login')
    await expect(page.getByRole('heading', { name: 'Sign in to TrustVault' })).toBeVisible()

    // 3. Login as Owner
    await page.locator('#email').fill(ownerEmail)
    await page.locator('#password').fill(password)
    await page.getByRole('button', { name: /^Sign In$/i }).click()
    await page.waitForURL('**/dashboard')
    await expect(page.getByRole('heading', { name: 'Vault Overview' })).toBeVisible()

    // 4. Upload a real text document to private Cloudflare R2
    await page.getByRole('link', { name: 'Quick Upload' }).click()
    await page.waitForURL('**/upload')
    await page.getByLabel('Document Title (optional)').fill('E2E Confidential Spec')
    await page.locator('#file').setInputFiles({
      name: `e2e-secret-${stamp}.txt`,
      mimeType: 'text/plain',
      buffer: Buffer.from('Confidential TrustVault E2E payload line 1\nConfidential line 2'),
    })
    await page.getByRole('button', { name: /Upload to Private Vault/i }).click()
    await page.waitForURL('**/documents/*')
    const docUrl = page.url()
    const docId = docUrl.split('/documents/')[1]

    // 5. Preview watermarked stream as Owner
    await page.getByRole('button', { name: /Load Watermarked Preview/i }).click()
    await expect(page.getByText('Confidential TrustVault E2E payload line 1')).toBeVisible()
    await expect(page.getByText(/CONFIDENTIAL — TRUSTVAULT/).first()).toBeVisible()

    // 6. Complete 6-Step Share Wizard (View Only + 24h expiry)
    await page.getByRole('link', { name: /Open 6-Step Share Wizard/i }).click()
    await page.waitForURL(`**/documents/${docId}/share`)
    await page.getByLabel('Registered User Email Address').fill(recipientEmail)
    await page.getByRole('button', { name: /^Add$/i }).click()
    await expect(page.getByText(recipientEmail)).toBeVisible()

    // Step 2 -> Step 3 (View Only default)
    await page.getByRole('button', { name: /Continue/i }).click()
    // Step 3 -> Step 4 (24 Hours preset)
    await page.getByRole('button', { name: /Continue/i }).click()
    await page.getByRole('button', { name: '24 Hours' }).click()
    // Step 4 -> Step 5 (Watermark)
    await page.getByRole('button', { name: /Continue/i }).click()
    // Step 5 -> Step 6 (Review & Trust Score)
    await page.getByRole('button', { name: /Continue/i }).click()
    await expect(page.getByText(/Share Trust Score:/i).first()).toBeVisible()
    await page.getByRole('button', { name: /Confirm & Grant Access/i }).click()
    await expect(page.getByText(`Granted access to: ${recipientEmail}`)).toBeVisible()

    // 7. Sign out Owner -> Sign in Recipient
    await page.getByRole('button', { name: 'Sign Out' }).click()
    await page.getByRole('button', { name: 'Sign Out' }).last().click()
    await page.waitForURL('**/login')
    await expect(page.getByRole('heading', { name: 'Sign in to TrustVault' })).toBeVisible()

    await page.locator('#email').fill(recipientEmail)
    await page.locator('#password').fill(password)
    await page.getByRole('button', { name: /^Sign In$/i }).click()
    await page.waitForURL('**/dashboard')

    await page.getByRole('link', { name: 'Shared With Me' }).first().click()
    await page.waitForURL('**/shared-with-me')
    await expect(page.getByText('E2E Confidential Spec')).toBeVisible()
    await expect(page.getByRole('table').getByText('Allowed')).toBeVisible()
    await expect(page.getByRole('table').getByText('Denied')).toBeVisible()

    // Open Preview as View-Only Recipient and confirm download stays blocked
    await page.getByRole('button', { name: 'Open Document' }).first().click()
    await page.waitForURL(`**/documents/${docId}`)
    await expect(page.getByText(/Downloading is disabled by the document owner/i)).toBeVisible()
    await expect(page.getByRole('button', { name: /Download File/i })).toHaveCount(0)

    const directDownloadStatus = await page.evaluate(async (id) => {
      const tabToken = window.sessionStorage.getItem('tv_tab_session_token') ?? ''
      const res = await fetch(`/api/documents/${id}/download`, {
        credentials: 'include',
        headers: { 'X-Tab-Session': tabToken },
      })
      return res.status
    }, docId)
    expect(directDownloadStatus).toBe(403)

    // 8. Sign out Recipient -> Sign in Owner -> Immediate Revoke via Shared By Me
    await page.getByRole('button', { name: 'Sign Out' }).click()
    await page.getByRole('button', { name: 'Sign Out' }).last().click()
    await page.waitForURL('**/login')
    await expect(page.getByRole('heading', { name: 'Sign in to TrustVault' })).toBeVisible()

    await page.locator('#email').fill(ownerEmail)
    await page.locator('#password').fill(password)
    await page.getByRole('button', { name: /^Sign In$/i }).click()
    await page.waitForURL('**/dashboard')

    await page.getByRole('link', { name: 'Shared By Me' }).first().click()
    await page.waitForURL('**/shared-by-me')
    await page.getByRole('button', { name: /^Revoke$/i }).first().click()
    await page.getByRole('button', { name: 'Revoke Access' }).click()
    await expect(page.getByText(/No active outbound shares/i)).toBeVisible()

    // 9. Verify Access Control, Audit Logs, Security Center, Settings pages render live data
    await page.getByRole('link', { name: 'Activity Logs' }).first().click()
    await page.waitForURL('**/audit')
    await expect(page.getByText('DOCUMENT_SHARED').first()).toBeVisible()
    await expect(page.getByText('ACCESS_REVOKED').first()).toBeVisible()

    await page.getByRole('link', { name: 'Security Center' }).first().click()
    await page.waitForURL('**/security')
    await expect(page.getByRole('heading', { name: 'Active Session & Anomaly Monitoring' })).toBeVisible()

    // 10. Clean up uploaded test document from R2 + DB
    await page.goto(`/documents/${docId}`)
    await page.getByRole('button', { name: /Delete Document/i }).click()
    await page.getByRole('button', { name: 'Delete Document' }).last().click()
    await page.waitForURL('**/documents')

    expect(consoleErrors).toEqual([])
  })

  test('tab isolation, close-reopen, URL copy into new tab, refresh, incognito, logout-back, and expiry UX', async ({
    browser,
  }) => {
    const context = await browser.newContext()
    const tabA = await context.newPage()
    const stamp = Date.now()
    const email = `e2e.tabs.${stamp}@trustvault.local`
    const password = 'TrustVault#Strong2026!'

    // Register & log in Tab A
    await tabA.goto('/register')
    await expect(tabA.getByRole('heading', { name: 'Create your TrustVault account' })).toBeVisible()
    await tabA.locator('#name').fill('Tab Isolation User')
    await tabA.locator('#email').fill(email)
    await tabA.locator('#password').fill(password)
    await tabA.locator('#confirmPassword').fill(password)
    await tabA.getByRole('button', { name: /Create Account/i }).click()
    await tabA.waitForURL('**/login')
    await expect(tabA.getByRole('heading', { name: 'Sign in to TrustVault' })).toBeVisible()

    await tabA.locator('#email').fill(email)
    await tabA.locator('#password').fill(password)
    await tabA.getByRole('button', { name: /^Sign In$/i }).click()
    await tabA.waitForURL('**/dashboard')
    await expect(tabA.getByRole('heading', { name: 'Vault Overview' })).toBeVisible()

    // Confirm localStorage never stores auth tokens while sessionStorage holds tab token
    const storageCheck = await tabA.evaluate(() => ({
      localStorageLen: window.localStorage.length,
      hasSessionTabToken: Boolean(window.sessionStorage.getItem('tv_tab_session_token')),
    }))
    expect(storageCheck.localStorageLen).toBe(0)
    expect(storageCheck.hasSessionTabToken).toBe(true)

    // Scenario E: Normal SPA navigation preserves the same authenticated tab session
    await tabA.getByRole('link', { name: 'My Documents' }).first().click()
    await tabA.waitForURL('**/documents')
    await tabA.getByRole('link', { name: 'Security Center' }).first().click()
    await tabA.waitForURL('**/security')
    await tabA.getByRole('link', { name: 'Overview' }).first().click()
    await tabA.waitForURL('**/dashboard')
    await expect(tabA.getByRole('heading', { name: 'Vault Overview' })).toBeVisible()

    // Scenario A: Opening another tab & switching tabs back to Tab A keeps Account A logged in
    const otherTab = await context.newPage()
    await otherTab.goto('/explore')
    await otherTab.bringToFront()
    await tabA.bringToFront()
    await expect(tabA.getByRole('heading', { name: 'Vault Overview' })).toBeVisible()
    await otherTab.close()

    // Scenario D: Browser refresh in active Tab A maintains session cleanly
    await tabA.reload()
    await expect(tabA.getByRole('heading', { name: 'Vault Overview' })).toBeVisible()

    // Simulated Duplicate Tab (cloned sessionStorage while Tab A stays open) is isolated to /login
    const activeToken = await tabA.evaluate(() => window.sessionStorage.getItem('tv_tab_session_token'))
    const dupTab = await context.newPage()
    await dupTab.addInitScript((tok: string) => {
      window.sessionStorage.setItem('tv_tab_session_token', tok)
    }, activeToken ?? '')
    await dupTab.goto('/dashboard')
    await dupTab.waitForURL('**/login')
    await dupTab.close()

    // Tab A must still be logged in after duplicate probe was rejected in dupTab!
    await tabA.bringToFront()
    await expect(tabA.getByRole('heading', { name: 'Vault Overview' })).toBeVisible()

    // Scenario 2: Copy /dashboard URL into new Tab B (same browser cookie jar!)
    const tabB = await context.newPage()
    await tabB.goto('/dashboard')
    await tabB.waitForURL('**/login')
    await expect(tabB.getByRole('heading', { name: 'Sign in to TrustVault' })).toBeVisible()
    // Cookie alone inside Tab B must still be rejected 401 by FastAPI backend!
    const cookieOnlyStatus = await tabB.evaluate(async () => {
      const r = await fetch('/api/documents/owned', { credentials: 'include' })
      return r.status
    })
    expect(cookieOnlyStatus).toBe(401)
    await tabB.close()

    // Scenario 4 & 11: Incognito context is also isolated and redirects to Login
    const incognito = await browser.newContext()
    const incPage = await incognito.newPage()
    await incPage.goto('/dashboard')
    await incPage.waitForURL('**/login')
    await incognito.close()

    // Scenario 5: Simulate expired/forged tab session -> reload shows expired session banner on /login
    await tabA.evaluate(() => {
      window.sessionStorage.setItem('tv_tab_session_token', 'forged-expired-tab-token')
    })
    await tabA.reload()
    await tabA.waitForURL('**/login')
    await expect(tabA.getByText('Your session has expired. Please log in again.')).toBeVisible()

    // Log back into Tab A, then test Scenario 1 (Close Tab A and reopen in fresh Tab C)
    await tabA.locator('#email').fill(email)
    await tabA.locator('#password').fill(password)
    await tabA.getByRole('button', { name: /^Sign In$/i }).click()
    await tabA.waitForURL('**/dashboard')
    await tabA.close()

    const tabReopen = await context.newPage()
    await tabReopen.goto('/')
    await expect(tabReopen.getByRole('heading', { name: /Your Documents\. Your Rules\./i })).toBeVisible()
    await tabReopen.goto('/dashboard')
    await tabReopen.waitForURL('**/login')

    // Log in again and test Scenario 4: Logout -> Back button + reload never reveal dashboard
    await tabReopen.locator('#email').fill(email)
    await tabReopen.locator('#password').fill(password)
    await tabReopen.getByRole('button', { name: /^Sign In$/i }).click()
    await tabReopen.waitForURL('**/dashboard')
    await expect(tabReopen.getByRole('heading', { name: 'Vault Overview' })).toBeVisible()

    await tabReopen.getByRole('button', { name: 'Sign Out' }).click()
    await tabReopen.getByRole('button', { name: 'Sign Out' }).last().click()
    await tabReopen.waitForURL('**/login')
    await tabReopen.goBack()
    await expect(tabReopen).not.toHaveURL(/\/dashboard/)
    await expect(tabReopen.getByRole('heading', { name: 'Vault Overview' })).toHaveCount(0)
    await tabReopen.goto('/dashboard')
    await tabReopen.waitForURL('**/login')

    await context.close()
  })

  test('real-time document sharing notifications, bell dropdown, Shared With Me columns, isolation, and revocation', async ({
    browser,
  }) => {
    const ctx1 = await browser.newContext()
    const ctx2 = await browser.newContext()
    const ctx3 = await browser.newContext()
    const page1 = await ctx1.newPage()
    const page2 = await ctx2.newPage()
    const page3 = await ctx3.newPage()

    const stamp = Date.now()
    const u1Email = `notif.u1.${stamp}@trustvault.local`
    const u2Email = `notif.u2.${stamp}@trustvault.local`
    const u3Email = `notif.u3.${stamp}@trustvault.local`
    const password = 'TrustVault#Strong2026!'

    async function regAndLogin(p: typeof page1, name: string, email: string) {
      await p.goto('/register')
      await expect(p.getByRole('heading', { name: 'Create your TrustVault account' })).toBeVisible()
      await p.locator('#name').fill(name)
      await p.locator('#email').fill(email)
      await p.locator('#password').fill(password)
      await p.locator('#confirmPassword').fill(password)
      await p.getByRole('button', { name: /Create Account/i }).click()
      await p.waitForURL('**/login')
      await expect(p.getByRole('heading', { name: 'Sign in to TrustVault' })).toBeVisible()
      await p.locator('#email').fill(email)
      await p.locator('#password').fill(password)
      await p.getByRole('button', { name: /^Sign In$/i }).click()
      await p.waitForURL('**/dashboard')
    }

    try {
      await regAndLogin(page1, 'Sender One', u1Email)
      await regAndLogin(page2, 'Recipient Two', u2Email)
      await regAndLogin(page3, 'Observer Three', u3Email)

      // Initially User 2 has no unread yellow dot
      await expect(page2.getByTestId('notification-unread-dot')).toHaveCount(0)

      // User 1 uploads Project_Report.pdf and shares View Only with User 2
      await page1.getByRole('link', { name: 'Quick Upload' }).click()
      await page1.waitForURL('**/upload')
      await page1.getByLabel('Document Title (optional)').fill('Project Report')
      await page1.locator('#file').setInputFiles({
        name: `Project_Report-${stamp}.pdf`,
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.7\nConfidential Project Report Content'),
      })
      await page1.getByRole('button', { name: /Upload to Private Vault/i }).click()
      await page1.waitForURL('**/documents/*')
      const docId = page1.url().split('/documents/')[1]

      await page1.getByRole('link', { name: /Open 6-Step Share Wizard/i }).click()
      await page1.waitForURL(`**/documents/${docId}/share`)
      await page1.getByLabel('Registered User Email Address').fill(u2Email)
      await page1.getByRole('button', { name: /^Add$/i }).click()
      await page1.getByRole('button', { name: /Continue/i }).click()
      await page1.getByRole('button', { name: /Continue/i }).click()
      await page1.getByRole('button', { name: /Continue/i }).click()
      await page1.getByRole('button', { name: /Continue/i }).click()
      await page1.getByRole('button', { name: /Confirm & Grant Access/i }).click()
      await expect(page1.getByText(`Granted access to: ${u2Email}`)).toBeVisible()

      // Sender User 1 must NOT receive a recipient notification
      await expect(page1.getByTestId('notification-unread-dot')).toHaveCount(0)

      // Observer User 3 must NOT receive User 2's notification
      await expect(page3.getByTestId('notification-unread-dot')).toHaveCount(0)

      // User 2 receives live notification WITHOUT refreshing page -> yellow dot appears!
      await expect(page2.getByTestId('notification-unread-dot')).toBeVisible({ timeout: 10_000 })

      // Refresh preserves unread state for User 2
      await page2.reload()
      await expect(page2.getByTestId('notification-unread-dot')).toBeVisible()

      // Open bell dropdown and inspect notification card
      await page2.getByRole('button', { name: /Notifications/i }).click()
      await expect(page2.getByRole('heading', { name: 'Notifications' })).toBeVisible()
      await expect(page2.getByText('New document shared with you').first()).toBeVisible()
      await expect(page2.getByText(`Project_Report-${stamp}.pdf`).first()).toBeVisible()
      await expect(page2.getByText(/Shared by:\s*Sender One/i).first()).toBeVisible()

      // Navigate to Shared With Me and verify table columns + New unread badge
      await page2.getByRole('link', { name: 'Shared With Me' }).first().click()
      await page2.waitForURL('**/shared-with-me')
      await expect(page2.getByText('Sender One').first()).toBeVisible()
      await expect(page2.getByText('Active').first()).toBeVisible()
      await expect(page2.getByLabel('Newly shared document').first()).toBeVisible()

      // Open bell again and click Mark as Read -> yellow dot disappears!
      await page2.getByRole('button', { name: /Notifications/i }).click()
      await page2.getByRole('button', { name: 'Mark as Read' }).first().click()
      await expect(page2.getByTestId('notification-unread-dot')).toHaveCount(0)

      // Open shared document from Shared With Me
      await page2.getByRole('button', { name: 'Open Document' }).first().click()
      await page2.waitForURL(`**/documents/${docId}`)
      await expect(page2.getByText(/Downloading is disabled by the document owner/i)).toBeVisible()

      // User 1 revokes access -> User 2 cannot access document via old notification URL
      await page1.goto(`/documents/${docId}/permissions`)
      await page1.getByRole('button', { name: 'Revoke' }).first().click()
      await page1.getByRole('button', { name: 'Revoke Access' }).click()
      await expect(page1.getByText(/No active shares/i)).toBeVisible()

      await page2.goto('/notifications')
      await page2.getByRole('button', { name: 'Open Document' }).first().click()
      await page2.waitForURL(`**/documents/${docId}`)
      await expect(page2.getByText(/not authorized|denied|forbidden|no longer|error/i).first()).toBeVisible()

      // Cleanup test doc
      await page1.goto(`/documents/${docId}`)
      await page1.getByRole('button', { name: /Delete Document/i }).click()
      await page1.getByRole('button', { name: 'Delete Document' }).last().click()
      await page1.waitForURL('**/documents')
    } finally {
      await ctx1.close()
      await ctx2.close()
      await ctx3.close()
    }
  })

  test('TEST 1-6: two simultaneous different users in two tabs of same browser window + independent close & logout', async ({
    browser,
  }) => {
    const sameWindow = await browser.newContext()
    const stamp = Date.now()
    const user1Email = `samewin.u1.${stamp}@trustvault.local`
    const user2Email = `samewin.u2.${stamp}@trustvault.local`
    const password = 'TrustVault#Strong2026!'

    async function signUpAndSignIn(tab: Awaited<ReturnType<typeof sameWindow.newPage>>, name: string, email: string) {
      await tab.goto('/register')
      await expect(tab.getByRole('heading', { name: 'Create your TrustVault account' })).toBeVisible()
      await tab.locator('#name').fill(name)
      await tab.locator('#email').fill(email)
      await tab.locator('#password').fill(password)
      await tab.locator('#confirmPassword').fill(password)
      await tab.getByRole('button', { name: /Create Account/i }).click()
      await tab.waitForURL('**/login')
      await expect(tab.getByRole('heading', { name: 'Sign in to TrustVault' })).toBeVisible()
      await tab.locator('#email').fill(email)
      await tab.locator('#password').fill(password)
      await tab.getByRole('button', { name: /^Sign In$/i }).click()
      await tab.waitForURL('**/dashboard')
      await expect(tab.getByRole('heading', { name: 'Vault Overview' })).toBeVisible()
    }

    // TEST 1: Tab 1 (User 1) and Tab 2 (User 2) simultaneously logged in within SAME browser context
    const tab1 = await sameWindow.newPage()
    await signUpAndSignIn(tab1, 'SameWin User One', user1Email)

    const tab2 = await sameWindow.newPage()
    await signUpAndSignIn(tab2, 'SameWin User Two', user2Email)

    // Switch back to Tab 1 -> MUST still be User 1!
    await tab1.bringToFront()
    await tab1.goto('/settings')
    await expect(tab1.getByText(user1Email).first()).toBeVisible()

    // Switch back to Tab 2 -> MUST still be User 2!
    await tab2.bringToFront()
    await tab2.goto('/settings')
    await expect(tab2.getByText(user2Email).first()).toBeVisible()

    // TEST 2 & TEST 3: Close Tab 1 (wait past grace timer), refresh Tab 2 -> User 2 remains logged in; new Tab 3 shows Login!
    await tab1.close()
    await tab2.waitForTimeout(4000)
    await tab2.reload()
    await expect(tab2.getByText(user2Email).first()).toBeVisible()

    const tab3 = await sameWindow.newPage()
    await tab3.goto('/dashboard')
    await tab3.waitForURL('**/login')
    await tab3.goto('/')
    await expect(tab3.getByRole('heading', { name: /Your Documents\. Your Rules\./i })).toBeVisible()

    // TEST 4 & TEST 6: Log Tab 3 in as User 1 -> Copy protected URL to new Tab B (unauthenticated) -> Logout Tab 2 -> Tab 3 User 1 stays alive!
    await tab3.goto('/login')
    await tab3.locator('#email').fill(user1Email)
    await tab3.locator('#password').fill(password)
    await tab3.getByRole('button', { name: /^Sign In$/i }).click()
    await tab3.waitForURL('**/dashboard')

    const copiedUrlTab = await sameWindow.newPage()
    await copiedUrlTab.goto('/dashboard')
    await copiedUrlTab.waitForURL('**/login')
    await copiedUrlTab.close()

    await tab2.getByRole('button', { name: 'Sign Out', exact: true }).click()
    await tab2.getByRole('button', { name: 'Sign Out', exact: true }).last().click()
    await tab2.waitForURL('**/login')

    // Tab 3 (User 1) MUST remain unaffected after Tab 2 (User 2) logged out!
    await tab3.reload()
    await tab3.goto('/settings')
    await expect(tab3.getByText(user1Email).first()).toBeVisible()

    // TEST 5: Close entire browser window -> reopen new window -> requires fresh login
    await sameWindow.close()
    const freshWindow = await browser.newContext()
    const freshPage = await freshWindow.newPage()
    await freshPage.goto('/dashboard')
    await freshPage.waitForURL('**/login')
    await freshWindow.close()
  })
})
