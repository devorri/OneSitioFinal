import { lazy, Suspense, useEffect } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import PublicLayout from './layouts/PublicLayout'
import AppLayout from './layouts/AppLayout'
import { RequireAuth, RequireDpwh, RequireStaff } from './auth/guards'
import Home from './pages/Home'
const Transparency = lazy(() => import('./pages/Transparency'))
const ProjectDetail = lazy(() => import('./pages/ProjectDetail'))
import Login from './pages/Login'
const Register = lazy(() => import('./pages/Register'))
import AuthCallback from './pages/AuthCallback'
import ResetPassword from './pages/ResetPassword'
import NotFound from './pages/NotFound'
import { InitialSplash, PageLoader } from './components/ui'
const Dashboard = lazy(() => import('./pages/app/Dashboard'))
const RequestDocument = lazy(() => import('./pages/app/RequestDocument'))
const MyRequests = lazy(() => import('./pages/app/MyRequests'))
const RequestDetail = lazy(() => import('./pages/app/RequestDetail'))
const Household = lazy(() => import('./pages/app/Household'))
const Profile = lazy(() => import('./pages/app/Profile'))
const StaffDashboard = lazy(() => import('./pages/staff/StaffDashboard'))
const Residents = lazy(() => import('./pages/staff/Residents'))
const ResidentDetail = lazy(() => import('./pages/staff/ResidentDetail'))
const Requests = lazy(() => import('./pages/staff/Requests'))
const Ledger = lazy(() => import('./pages/staff/Ledger'))
const Projects = lazy(() => import('./pages/staff/Projects'))
const ProjectWorkspace = lazy(() => import('./pages/staff/ProjectWorkspace'))
const ProjectReports = lazy(() => import('./pages/staff/ProjectReports'))
const AdminReports = lazy(() => import('./pages/staff/AdminReports'))
const MyReports = lazy(() => import('./pages/app/MyReports'))
const DpwhDashboard = lazy(() => import('./pages/dpwh/DpwhDashboard'))
const DpwhReview = lazy(() => import('./pages/dpwh/DpwhReview'))
const DpwhReports = lazy(() => import('./pages/dpwh/DpwhReports'))

// Scroll to the top on a normal page change.
function ScrollToHash() {
  const { pathname, hash } = useLocation()

  useEffect(() => {
    // section links (/#services) are smooth-scrolled by PublicLayout; OAuth hashes are left alone
    if (hash) return
    window.scrollTo(0, 0)
  }, [pathname, hash])

  return null
}

export default function App() {
  return (
    <>
      <InitialSplash minMs={1800} />
      <ScrollToHash />
      <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route element={<PublicLayout />}>
          <Route path="/" element={<Home />} />
          <Route path="/transparency" element={<Transparency />} />
          <Route path="/projects/:id" element={<ProjectDetail />} />
          <Route path="/register" element={<Register />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="*" element={<NotFound />} />
        </Route>

        <Route path="/login" element={<Login />} />
        <Route path="/auth/callback" element={<AuthCallback />} />

        <Route path="/app" element={<RequireAuth><AppLayout variant="resident" /></RequireAuth>}>
          <Route index element={<Dashboard />} />
          <Route path="request" element={<RequestDocument />} />
          <Route path="requests" element={<MyRequests />} />
          <Route path="requests/:id" element={<RequestDetail />} />
          <Route path="household" element={<Household />} />
          <Route path="reports" element={<MyReports />} />
          <Route path="profile" element={<Profile />} />
          <Route path="*" element={<NotFound />} />
        </Route>

        <Route path="/staff" element={<RequireStaff><AppLayout variant="staff" /></RequireStaff>}>
          <Route index element={<StaffDashboard />} />
          <Route path="residents" element={<Residents />} />
          <Route path="residents/:id" element={<ResidentDetail />} />
          <Route path="requests" element={<Requests />} />
          <Route path="ledger" element={<Ledger />} />
          <Route path="projects" element={<Projects />} />
          <Route path="projects/:id" element={<ProjectWorkspace />} />
          <Route path="reports" element={<ProjectReports />} />
          <Route path="logs" element={<AdminReports />} />
          <Route path="*" element={<NotFound />} />
        </Route>

        <Route path="/dpwh" element={<RequireDpwh><AppLayout variant="dpwh" /></RequireDpwh>}>
          <Route index element={<DpwhDashboard />} />
          <Route path="projects/:id" element={<DpwhReview />} />
          <Route path="reports" element={<DpwhReports />} />
          <Route path="*" element={<NotFound />} />
        </Route>

        <Route path="/resident" element={<Navigate to="/app" replace />} />
      </Routes>
      </Suspense>
    </>
  )
}
