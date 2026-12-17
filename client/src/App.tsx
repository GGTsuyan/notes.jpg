import { Route, Routes } from 'react-router';
import { Layout } from './components/Layout';
import { AboutPage } from './pages/AboutPage';
import { AddPagesPage } from './pages/AddPagesPage';
import { ExportPage } from './pages/ExportPage';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PreviewPage } from './pages/PreviewPage';
import { ReviewPage } from './pages/ReviewPage';

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="preview" element={<PreviewPage />} />
        <Route path="review" element={<ReviewPage />} />
        <Route path="add-pages" element={<AddPagesPage />} />
        <Route path="export" element={<ExportPage />} />
        <Route path="about" element={<AboutPage />} />
        <Route path="about/privacy" element={<AboutPage tab="privacy" />} />
        <Route path="about/maker" element={<AboutPage tab="maker" />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
