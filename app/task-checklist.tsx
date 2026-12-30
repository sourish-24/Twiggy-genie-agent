import { Check, CircleAlert, LoaderCircle } from "lucide-react";
import type { TaskRow } from "../lib/tasks";

const states: Record<TaskRow["status"], string> = {
  pending: "Pending",
  running: "In progress",
  done: "Done",
  blocked: "Paused",
  failed: "Failed",
};

export function TaskChecklist({ tasks }: { tasks: TaskRow[] }) {
  if (!tasks.length) return null;
  const completed = tasks.filter((task) => task.status === "done").length;
  return (
    <section className="task-list" aria-label="Genie tasks" aria-live="polite">
      <div className="task-heading">
        Tasks{" "}
        <span>
          {completed} of {tasks.length}
        </span>
      </div>
      <ol>
        {tasks.map(({ label, status }, index) => (
          <li key={index} data-status={status}>
            <span className="task-box" aria-hidden="true">
              {status === "done" && <Check />}
              {status === "running" && <LoaderCircle />}
              {(status === "failed" || status === "blocked") && <CircleAlert />}
            </span>
            <span>{label}</span>
            <small>{states[status]}</small>
          </li>
        ))}
      </ol>
    </section>
  );
}
