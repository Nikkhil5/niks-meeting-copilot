import threading
import time
import uuid
import logging
from typing import Dict, Any, Optional
from dataclasses import dataclass
from datetime import datetime, timedelta

logger = logging.getLogger(__name__)

@dataclass
class TaskInfo:
    task_id: str
    status: str  # pending, processing, completed, error
    stage: str
    progress: int  # 0-100
    message: str
    result: Optional[Dict[Any, Any]] = None
    error: Optional[str] = None
    created_at: datetime = None
    updated_at: datetime = None

    def __post_init__(self):
        if self.created_at is None:
            self.created_at = datetime.now()
        if self.updated_at is None:
            self.updated_at = self.created_at

class TaskManager:
    def __init__(self):
        self.tasks: Dict[str, TaskInfo] = {}
        self.lock = threading.Lock()
        # Start a background thread to clean up old tasks
        self.cleanup_thread = threading.Thread(target=self._cleanup_old_tasks, daemon=True)
        self.cleanup_thread.start()

    def create_task(self) -> str:
        """Create a new task and return its ID."""
        task_id = str(uuid.uuid4())
        task = TaskInfo(
            task_id=task_id,
            status="pending",
            stage="Initializing",
            progress=0,
            message="Task created"
        )
        with self.lock:
            self.tasks[task_id] = task
        logger.info(
            "Task created",
            extra={'extra_fields': {
                'component': 'task_manager', 'event': 'task_created',
                'task_id': task_id
            }}
        )
        return task_id

    def update_task(self, task_id: str, status: str = None, stage: str = None,
                   progress: int = None, message: str = None,
                   result: Dict[Any, Any] = None, error: str = None):
        """Update a task's information."""
        with self.lock:
            if task_id not in self.tasks:
                logger.warning(
                    "Attempted to update unknown task",
                    extra={'extra_fields': {
                        'component': 'task_manager', 'event': 'task_update_missing',
                        'task_id': task_id
                    }}
                )
                return
            task = self.tasks[task_id]
            if status is not None:
                task.status = status
            if stage is not None:
                task.stage = stage
            if progress is not None:
                task.progress = progress
            if message is not None:
                task.message = message
            if result is not None:
                task.result = result
            if error is not None:
                task.error = error
            task.updated_at = datetime.now()
            snapshot = (task.status, task.stage, task.progress)

        log_level = logging.ERROR if error is not None else logging.INFO
        logger.log(
            log_level,
            f"Task updated: {snapshot[0]} - {snapshot[1]} ({snapshot[2]}%)",
            extra={'extra_fields': {
                'component': 'task_manager', 'event': 'task_updated',
                'task_id': task_id, 'status': snapshot[0],
                'stage': snapshot[1], 'progress': snapshot[2],
                'error': error
            }}
        )

    def get_task(self, task_id: str) -> Optional[TaskInfo]:
        """Get a task by ID."""
        with self.lock:
            return self.tasks.get(task_id)

    def delete_task(self, task_id: str):
        """Delete a task."""
        with self.lock:
            if task_id in self.tasks:
                del self.tasks[task_id]
                logger.info(
                    "Task deleted",
                    extra={'extra_fields': {
                        'component': 'task_manager', 'event': 'task_deleted',
                        'task_id': task_id
                    }}
                )

    def _cleanup_old_tasks(self):
        """Background thread to remove tasks older than 1 hour."""
        while True:
            try:
                now = datetime.now()
                to_delete = []
                with self.lock:
                    for task_id, task in self.tasks.items():
                        if now - task.updated_at > timedelta(hours=1):
                            to_delete.append(task_id)
                    for task_id in to_delete:
                        del self.tasks[task_id]
                if to_delete:
                    logger.info(
                        f"Cleaned up {len(to_delete)} expired task(s)",
                        extra={'extra_fields': {
                            'component': 'task_manager', 'event': 'task_cleanup',
                            'removed_count': len(to_delete)
                        }}
                    )
                # Sleep for 5 minutes
                time.sleep(300)
            except Exception as e:
                logger.warning(
                    f"Task cleanup loop error: {str(e)}",
                    extra={'extra_fields': {
                        'component': 'task_manager', 'event': 'task_cleanup_error',
                        'error': str(e)
                    }}
                )
                # In case of error, sleep a bit and continue
                time.sleep(60)

# Global task manager instance
task_manager = TaskManager()