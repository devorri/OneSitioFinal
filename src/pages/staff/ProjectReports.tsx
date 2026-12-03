import { usePageTitle } from '../../usePageTitle'
import ReportsList from '../../components/ReportsList'

export default function ProjectReports() {
  usePageTitle('Citizen reports • OneSitio')
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Citizen reports</h1>
          <p className="page-sub">Residents who think a posted project isn’t real or doesn’t match. DPWH sees these too. Reporters stay anonymous.</p>
        </div>
      </div>
      <ReportsList scope="staff" />
    </>
  )
}
