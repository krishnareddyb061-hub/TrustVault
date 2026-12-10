import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { ProtectedRoute } from '@/components/ProtectedRoute'
import { AuthProvider } from '@/context/AuthContext'
import { ToastProvider } from '@/context/ToastContext'
import { AdminDashboardPage } from '@/pages/AdminDashboardPage'
import { AuditLogsPage } from '@/pages/AuditLogsPage'
import { DashboardPage } from '@/pages/DashboardPage'
import { DocumentDetailsPage } from '@/pages/DocumentDetailsPage'
import { ForgotPasswordPage } from '@/pages/auth/ForgotPasswordPage'
import { MfaVerifyPage } from '@/pages/auth/MfaVerifyPage'
import { ResetPasswordPage } from '@/pages/auth/ResetPasswordPage'
import { VerifyEmailPage } from '@/pages/auth/VerifyEmailPage'
import { LandingPage } from '@/pages/landing/LandingPage'
import { LoginPage } from '@/pages/LoginPage'
import { ManagePermissionsPage } from '@/pages/ManagePermissionsPage'
import { MyDocumentsPage } from '@/pages/MyDocumentsPage'
import { NotificationsPage } from '@/pages/notifications/NotificationsPage'
import { ProfilePage } from '@/pages/ProfilePage'
import { RegisterPage } from '@/pages/RegisterPage'
import { SecurityCenterPage } from '@/pages/security/SecurityCenterPage'
import { SettingsPage } from '@/pages/settings/SettingsPage'
import { AccessControlCenterPage } from '@/pages/sharing/AccessControlCenterPage'
import { ShareDocumentPage } from '@/pages/ShareDocumentPage'
import { SharedDocumentsPage } from '@/pages/sharing/SharedDocumentsPage'
import { SharedWithMePage } from '@/pages/SharedWithMePage'
import { UploadDocumentPage } from '@/pages/UploadDocumentPage'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
})

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <AuthProvider>
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route path="/explore" element={<LandingPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/verify-email" element={<VerifyEmailPage />} />
              <Route path="/mfa" element={<MfaVerifyPage />} />

              <Route
                path="/dashboard"
                element={
                  <ProtectedRoute>
                    <DashboardPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/documents"
                element={
                  <ProtectedRoute>
                    <MyDocumentsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/shared"
                element={
                  <ProtectedRoute>
                    <SharedDocumentsPage defaultTab="shared-with-me" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/sharing"
                element={
                  <ProtectedRoute>
                    <ShareDocumentPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/audit-logs"
                element={
                  <ProtectedRoute>
                    <AuditLogsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/shared-with-me"
                element={
                  <ProtectedRoute>
                    <SharedWithMePage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/shared-by-me"
                element={
                  <ProtectedRoute>
                    <SharedDocumentsPage defaultTab="shared-by-me" />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/share"
                element={
                  <ProtectedRoute>
                    <ShareDocumentPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/upload"
                element={
                  <ProtectedRoute>
                    <UploadDocumentPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/documents/:documentId"
                element={
                  <ProtectedRoute>
                    <DocumentDetailsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/documents/:documentId/share"
                element={
                  <ProtectedRoute>
                    <ShareDocumentPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/documents/:documentId/permissions"
                element={
                  <ProtectedRoute>
                    <ManagePermissionsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/documents/:documentId/audit"
                element={
                  <ProtectedRoute>
                    <AuditLogsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/audit"
                element={
                  <ProtectedRoute>
                    <AuditLogsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/access-control"
                element={
                  <ProtectedRoute>
                    <AccessControlCenterPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/security"
                element={
                  <ProtectedRoute>
                    <SecurityCenterPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/notifications"
                element={
                  <ProtectedRoute>
                    <NotificationsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/settings"
                element={
                  <ProtectedRoute>
                    <SettingsPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/profile"
                element={
                  <ProtectedRoute>
                    <ProfilePage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/admin"
                element={
                  <ProtectedRoute requireAdmin>
                    <AdminDashboardPage />
                  </ProtectedRoute>
                }
              />

              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
          </AuthProvider>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  )
}

export default App
