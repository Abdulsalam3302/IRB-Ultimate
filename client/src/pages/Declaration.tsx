import { useEffect } from "react";
import { useLocation, useParams } from "wouter";

/** The declarations are now part of the last step. Old links still work. */
export default function Declaration() {
  const { id } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  useEffect(() => {
    setLocation(/^\d+$/.test(id || "") ? `/apply/${id}/submit#declarations` : "/dashboard", { replace: true });
  }, [id, setLocation]);
  return null;
}
