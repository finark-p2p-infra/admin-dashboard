import { Typography } from '@mui/material';

export default function PlaceholderPage({ title }: { title: string }) {
  return <Typography component="h1" variant="h4">{title}</Typography>;
}
