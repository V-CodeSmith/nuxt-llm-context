export default defineNuxtRouteMiddleware((to) => {
  if (to.path.startsWith('/admin')) return navigateTo('/login')
})
