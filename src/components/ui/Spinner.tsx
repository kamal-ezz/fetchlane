export default function Spinner() {
  return (
    <span
      className="inline-block size-[0.85rem] flex-none rounded-full border-2 border-accent/25 border-t-accent animate-spinner motion-reduce:animate-none"
      aria-hidden="true"
    />
  );
}
