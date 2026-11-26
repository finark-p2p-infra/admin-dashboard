import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSampleUsers } from '../data/SampleUsersContext';
import CreateUserPage from './CreateUserPage';
import type { CreateUserFormValues } from './CreateUserPage';

export default function CreateSampleUserPage() {
  const { createUser, storageError } = useSampleUsers();
  const navigate = useNavigate();
  const [error, setError] = useState('');

  function handleSubmit(values: CreateUserFormValues) {
    setError('');
    try {
      const user = createUser(values);
      navigate(`/users-wallets/${encodeURIComponent(user.id)}`, { state: { sampleCreated: true } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create the sample user.');
    }
  }

  return <CreateUserPage onSubmit={handleSubmit} error={error || storageError} />;
}
