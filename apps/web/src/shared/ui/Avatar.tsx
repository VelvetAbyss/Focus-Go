import { useEffect, useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { watchAvatarUrl } from '../avatars/avatarStorage'
import { generateDicebearAvatar, initialsFromName } from '../avatars/dicebearAvatar'

type AvatarProps = {
  /** Display name — used to derive initials text for the DiceBear fallback. */
  name?: string
  /** Optional uploaded image hash (in syncBlobCache). Takes precedence over DiceBear. */
  blobHash?: string | null
  onPhotoReady?: (hash: string | null) => void
  /** Optional override seed for DiceBear (defaults to entity name). */
  seed?: string
  /** Pixel size of the avatar. */
  size?: number
  /** Round shape (default) or rounded-square. */
  shape?: 'circle' | 'rounded'
  className?: string
  /** Optional aria-label override. */
  alt?: string
}

const Avatar = ({
  name,
  blobHash,
  onPhotoReady,
  seed,
  size = 40,
  shape = 'circle',
  className,
  alt,
}: AvatarProps) => {
  const [photo, setPhoto] = useState<{ hash: string; url: string } | null>(null)
  const initialsText = useMemo(() => initialsFromName(name), [name])
  const fallbackSrc = useMemo(
    () => generateDicebearAvatar({ seed: seed || name || '?', initialsText }),
    [initialsText, name, seed],
  )

  useEffect(() => {
    setPhoto(null)
    if (!blobHash) return
    return watchAvatarUrl(blobHash, url => {
      setPhoto(url ? { hash: blobHash, url } : null)
      if (!url) onPhotoReady?.(null)
    })
  }, [blobHash, onPhotoReady])

  const src = photo && photo.hash === blobHash ? photo.url : fallbackSrc
  const radiusClass = shape === 'circle' ? 'rounded-full' : 'rounded-[var(--radius-sm)]'

  return (
    <img
      src={src}
      onLoad={onPhotoReady && blobHash && src !== fallbackSrc ? () => onPhotoReady(blobHash) : undefined}
      alt={alt ?? name ?? 'Avatar'}
      width={size}
      height={size}
      className={cn(
        'shrink-0 select-none bg-[color:var(--bg-muted)] object-cover',
        radiusClass,
        className,
      )}
      style={{ width: size, height: size }}
      draggable={false}
    />
  )
}

export default Avatar
