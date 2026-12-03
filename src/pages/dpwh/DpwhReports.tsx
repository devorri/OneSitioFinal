import { usePageTitle } from '../../usePageTitle'
import ReportsList from '../../components/ReportsList'

export default function DpwhReports() {
  usePageTitle('Citizen reports • DPWH • OneSitio')
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Citizen reports</h1>
          <p className="page-sub">Reports from verified residents that a posted project isn’t real, isn’t finished, or doesn’t match its documents.</p>
        </div>
      </div>
      <ReportsList scope="dpwh" />
    </>
  )
}
