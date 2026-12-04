import type { Metadata } from 'next';
import NotesView from '@/components/NotesView';

export const metadata: Metadata = {
  title: 'Meeting notes',
  robots: { index: false, follow: false },
};

export default function Page({ params }: { params: { slug: string } }) {
  return (
    <main>
      <NotesView slug={params.slug} />
    </main>
  );
}