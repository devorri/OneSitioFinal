import { Link } from 'react-router-dom'
import { usePageTitle } from '../../usePageTitle'
import ReportsList from '../../components/ReportsList'

export default function MyReports() {
  usePageTitle('My project reports • OneSitio')
  return (
    <>
      <div className="page-head">
        <div>
          <h1>My project reports</h1>
          <p className="page-sub">Mga report mo sa mga proyekto at ang sagot ng barangay o DPWH. Para mag-report, buksan ang proyekto sa <Link to="/#projects">home page</Link>.</p>
        </div>
      </div>
      <ReportsList scope="mine" title="Reports I filed" />
    </>
  )
}
