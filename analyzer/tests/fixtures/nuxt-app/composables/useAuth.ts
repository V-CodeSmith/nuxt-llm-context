export interface User {
  id: number
  name: string
}

export function useAuth() {
  const user = useState<User | null>('user', () => null)
  function login(name: string) {
    user.value = { id: 1, name }
  }
  const isAuthed = computed(() => !!user.value)
  return { user, isAuthed, login }
}
