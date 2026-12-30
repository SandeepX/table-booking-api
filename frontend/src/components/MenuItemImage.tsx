import { useEffect, useState } from 'react';

export function MenuItemImage({
  src,
  alt,
  className,
}: {
  src: string | null | undefined;
  alt: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  const classes = ['menu-image', className].filter(Boolean).join(' ');
  if (src && !failed) {
    return (
      <img
        className={classes}
        src={src}
        alt={alt}
        loading="lazy"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span className={`${classes} menu-image--placeholder`} role="img" aria-label={`No image for ${alt}`}>
      No image
    </span>
  );
}
