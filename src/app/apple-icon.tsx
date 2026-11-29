import { renderAppIcon } from '@/lib/appIcon';

export const contentType = 'image/png';
export const size = { width: 180, height: 180 };

export default function AppleIcon() {
  return renderAppIcon(size.width);
}
