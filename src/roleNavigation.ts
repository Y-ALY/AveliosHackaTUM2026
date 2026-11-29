export function modeHref(path: '/' | '/student' | '/teacher' = '/') {
  const params = new URLSearchParams(location.search);
  for (const key of ['role', 'review', 'debrief', 'teacherPreview']) params.delete(key);
  if (path !== '/student') params.delete('patient');
  return params.size ? `${path}?${params}` : path;
}
