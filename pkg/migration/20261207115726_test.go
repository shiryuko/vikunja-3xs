// Vikunja is a to-do list application to facilitate your life.
// Copyright 2018-present Vikunja and contributors. All rights reserved.
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the GNU Affero General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

package migration

import (
	"testing"

	"code.vikunja.io/api/pkg/db"

	"github.com/stretchr/testify/require"
	"xorm.io/xorm"
	"xorm.io/xorm/schemas"
)

type tasksBeforeTaskGroup20261207115726 struct {
	ID    int64  `xorm:"bigint autoincr not null unique pk"`
	Title string `xorm:"TEXT not null"`
	Done  bool   `xorm:"INDEX null"`
}

func (tasksBeforeTaskGroup20261207115726) TableName() string {
	return "tasks"
}

type tasksWithTaskGroup20261207115726 struct {
	ID        int64  `xorm:"bigint autoincr not null unique pk"`
	Title     string `xorm:"TEXT not null"`
	Done      bool   `xorm:"INDEX null"`
	TaskGroup int64  `xorm:"bigint not null default 0"`
}

func (tasksWithTaskGroup20261207115726) TableName() string {
	return "tasks"
}

func TestAddTaskGroupToTasks20261207115726(t *testing.T) {
	x, err := db.CreateTestEngine()
	require.NoError(t, err)

	before := tasksBeforeTaskGroup20261207115726{}
	t.Cleanup(func() {
		require.NoError(t, x.DropTables(before))
	})
	require.NoError(t, x.DropTables(before))
	require.NoError(t, x.Sync2(before))

	_, err = x.Insert(&tasksBeforeTaskGroup20261207115726{ID: 1, Title: "existing", Done: true})
	require.NoError(t, err)

	indexesBefore := tasksTable20261207115726(t, x).Indexes
	require.NotEmpty(t, indexesBefore)

	require.NoError(t, addTaskGroupToTasks20261207115726(x))
	require.NoError(t, addTaskGroupToTasks20261207115726(x))

	after := tasksTable20261207115726(t, x)
	require.NotNil(t, after.GetColumn("task_group"))
	for name, index := range indexesBefore {
		preserved, found := after.Indexes[name]
		require.Truef(t, found, "migration dropped index %s", name)
		require.Equal(t, index.Cols, preserved.Cols)
	}

	// Existing tasks start out without a group.
	got := tasksWithTaskGroup20261207115726{}
	has, err := x.ID(int64(1)).Get(&got)
	require.NoError(t, err)
	require.True(t, has)
	require.Equal(t, "existing", got.Title)
	require.True(t, got.Done)
	require.Zero(t, got.TaskGroup)
}

func tasksTable20261207115726(t *testing.T, x *xorm.Engine) *schemas.Table {
	t.Helper()
	tables, err := x.DBMetas()
	require.NoError(t, err)
	for _, table := range tables {
		if table.Name == "tasks" {
			return table
		}
	}
	t.Fatal("tasks table missing")
	return nil
}
