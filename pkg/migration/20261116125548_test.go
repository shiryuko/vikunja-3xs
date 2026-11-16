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

type tasksBeforeIsFixed20261116125548 struct {
	ID    int64  `xorm:"bigint autoincr not null unique pk"`
	Title string `xorm:"TEXT not null"`
	Done  bool   `xorm:"INDEX null"`
}

func (tasksBeforeIsFixed20261116125548) TableName() string {
	return "tasks"
}

type tasksWithIsFixed20261116125548 struct {
	ID      int64  `xorm:"bigint autoincr not null unique pk"`
	Title   string `xorm:"TEXT not null"`
	Done    bool   `xorm:"INDEX null"`
	IsFixed bool   `xorm:"not null default false"`
}

func (tasksWithIsFixed20261116125548) TableName() string {
	return "tasks"
}

func TestAddIsFixedToTasks20261116125548(t *testing.T) {
	x, err := db.CreateTestEngine()
	require.NoError(t, err)

	before := tasksBeforeIsFixed20261116125548{}
	t.Cleanup(func() {
		require.NoError(t, x.DropTables(before))
	})
	require.NoError(t, x.DropTables(before))
	require.NoError(t, x.Sync2(before))

	_, err = x.Insert(&tasksBeforeIsFixed20261116125548{ID: 1, Title: "existing", Done: true})
	require.NoError(t, err)

	indexesBefore := tasksIndexes20261116125548(t, x)
	require.NotEmpty(t, indexesBefore)

	require.NoError(t, addIsFixedToTasks20261116125548(x))
	require.NoError(t, addIsFixedToTasks20261116125548(x))

	after := tasksTable20261116125548(t, x)
	require.NotNil(t, after.GetColumn("is_fixed"))
	for name, index := range indexesBefore {
		preserved, found := after.Indexes[name]
		require.Truef(t, found, "migration dropped index %s", name)
		require.Equal(t, index.Cols, preserved.Cols)
	}

	got := tasksWithIsFixed20261116125548{}
	has, err := x.ID(int64(1)).Get(&got)
	require.NoError(t, err)
	require.True(t, has)
	require.Equal(t, "existing", got.Title)
	require.True(t, got.Done)
	require.False(t, got.IsFixed)
}

func tasksTable20261116125548(t *testing.T, x *xorm.Engine) *schemas.Table {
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

func tasksIndexes20261116125548(t *testing.T, x *xorm.Engine) map[string]*schemas.Index {
	t.Helper()
	table := tasksTable20261116125548(t, x)
	return table.Indexes
}
