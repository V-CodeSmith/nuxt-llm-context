export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  return [{ id: 1, name: 'Shoe' }]
})
