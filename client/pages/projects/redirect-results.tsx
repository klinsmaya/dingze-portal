import { Navigate } from 'react-router';

export default function RedirectToResults() {
  return <Navigate to='../results' replace />;
}
